import { readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { describeToolUse, listTranscripts } from './adapters/claude-code.ts';
import type { Db } from './db.ts';
import { CHARS_PER_TOKEN } from './saver.ts';

/**
 * Token audit: where did the tokens go? Reads Claude Code transcripts
 * (usage is recorded per API request) and the saver's own event log.
 *
 * Key idea: anything that enters a session is re-read on every later turn,
 * so the real cost of a tool output is its size x the turns that followed.
 */

export interface SessionCost {
  sessionId: string;
  project: string;
  requests: number;
  reread: number; // input + cache read + cache write, summed over requests
  output: number;
  peak: number;
  lastTs: string;
}

export interface CostlyOutput {
  sessionId: string;
  project: string;
  what: string;
  tokens: number;
  turnsAfter: number;
  compounded: number;
}

export interface SaverSummary {
  kind: string;
  count: number;
  tokens: number;
  compounded: number;
}

export interface Audit {
  sessions: SessionCost[];
  outputs: CostlyOutput[];
  saver: SaverSummary[];
}

function resultChars(content: unknown): number {
  if (typeof content === 'string') return content.length;
  if (Array.isArray(content)) {
    return content.reduce((n, b: any) => n + (typeof b?.text === 'string' ? b.text.length : 0), 0);
  }
  return 0;
}

interface ParsedSession {
  cost: SessionCost;
  outputs: CostlyOutput[];
  requestTimes: string[];
}

export function parseSession(content: string): ParsedSession | null {
  const seen = new Set<string>();
  const toolUses = new Map<string, { name: string; input: Record<string, unknown> }>();
  const requestTimes: string[] = [];
  const pending: { what: string; chars: number; at: number }[] = [];
  const cost: SessionCost = { sessionId: '', project: '', requests: 0, reread: 0, output: 0, peak: 0, lastTs: '' };

  for (const line of content.split('\n')) {
    if (!line.trim()) continue;
    let e: any;
    try {
      e = JSON.parse(line);
    } catch {
      continue;
    }
    if (e.isSidechain) continue;
    if (e.sessionId && !cost.sessionId) cost.sessionId = e.sessionId;
    if (e.cwd) cost.project = e.cwd;
    if (e.type === 'assistant') {
      for (const b of e.message?.content ?? []) {
        if (b?.type === 'tool_use') toolUses.set(b.id, { name: b.name, input: b.input ?? {} });
      }
      const u = e.message?.usage;
      const id = e.requestId ?? e.message?.id;
      if (u && id && !seen.has(id)) {
        seen.add(id);
        const ctx = (u.input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0);
        cost.requests++;
        cost.reread += ctx;
        cost.output += u.output_tokens ?? 0;
        cost.peak = Math.max(cost.peak, ctx);
        if (e.timestamp) {
          requestTimes.push(e.timestamp);
          cost.lastTs = e.timestamp;
        }
      }
    } else if (e.type === 'user' && Array.isArray(e.message?.content)) {
      for (const b of e.message.content) {
        if (b?.type !== 'tool_result') continue;
        const chars = resultChars(b.content);
        if (chars > 0) pending.push({ what: describeToolUse(toolUses.get(b.tool_use_id)), chars, at: cost.requests });
      }
    }
  }
  if (!cost.requests) return null;
  const outputs = pending.map((p) => {
    const tokens = Math.round(p.chars / CHARS_PER_TOKEN);
    const turnsAfter = cost.requests - p.at;
    return { sessionId: cost.sessionId, project: cost.project, what: p.what, tokens, turnsAfter, compounded: tokens * turnsAfter };
  });
  return { cost, outputs, requestTimes };
}

export function runAudit(db: Db, opts: { days: number; files?: string[]; top?: number }): Audit {
  const since = new Date(Date.now() - opts.days * 86_400_000);
  const sinceIso = since.toISOString();
  const top = opts.top ?? 8;
  const sessions: SessionCost[] = [];
  let outputs: CostlyOutput[] = [];
  const times = new Map<string, string[]>();

  for (const f of opts.files ?? listTranscripts()) {
    try {
      if (statSync(f).mtime < since) continue;
      const parsed = parseSession(readFileSync(f, 'utf8'));
      if (!parsed || parsed.cost.lastTs < sinceIso) continue;
      sessions.push(parsed.cost);
      outputs.push(...parsed.outputs);
      times.set(parsed.cost.sessionId, parsed.requestTimes);
    } catch {
      // unreadable transcript
    }
  }
  outputs = outputs.sort((a, b) => b.compounded - a.compounded).slice(0, top);

  const events = db
    .prepare(`SELECT ts, session_id AS sessionId, kind, saved_chars AS chars FROM saver_events WHERE ts >= ?`)
    .all(sinceIso) as { ts: string; sessionId: string | null; kind: string; chars: number }[];
  const byKind = new Map<string, SaverSummary>();
  for (const ev of events) {
    const tokens = Math.round(ev.chars / CHARS_PER_TOKEN);
    const after = (ev.sessionId && times.get(ev.sessionId)?.filter((t) => t > ev.ts).length) || 0;
    const s = byKind.get(ev.kind) ?? { kind: ev.kind, count: 0, tokens: 0, compounded: 0 };
    s.count++;
    s.tokens += tokens;
    s.compounded += tokens * Math.max(after, 1);
    byKind.set(ev.kind, s);
  }
  return { sessions: sessions.sort((a, b) => b.reread - a.reread), outputs, saver: [...byKind.values()] };
}

// ------------------------------------------------------------------ report

export function fmt(n: number): string {
  if (n >= 1e9) return `${(n / 1e9).toFixed(1)}B`;
  if (n >= 1e6) return `${(n / 1e6).toFixed(1)}M`;
  if (n >= 1e3) return `${Math.round(n / 1e3)}k`;
  return String(Math.round(n));
}

const home = homedir();
const short = (p: string) => (p.startsWith(home) ? `~${p.slice(home.length)}` : p);

const SAVER_LABELS: Record<string, string> = {
  duplicate_read: 'duplicate reads skipped',
  capped_read: 'large reads capped',
  trimmed_output: 'large outputs trimmed',
  handoff: 'sessions restarted with a handoff',
};

export function formatAudit(a: Audit, days: number, saverOn: boolean): string {
  const out: string[] = [];
  const total = a.sessions.reduce(
    (t, s) => ({ req: t.req + s.requests, reread: t.reread + s.reread, output: t.output + s.output, peak: Math.max(t.peak, s.peak) }),
    { req: 0, reread: 0, output: 0, peak: 0 },
  );
  out.push(`Token audit: last ${days} day(s), ${total.req} agent requests across ${a.sessions.length} session(s)\n`);
  if (!total.req) return out.concat('No Claude Code sessions found in this period.').join('\n');
  const share = total.reread / (total.reread + total.output);
  out.push(`  Context re-read  ${fmt(total.reread).padStart(7)}  (${(share * 100).toFixed(1)}% of all tokens)`);
  out.push(`  Output           ${fmt(total.output).padStart(7)}`);
  out.push(`  Avg context/turn ${fmt(total.reread / total.req).padStart(7)}   peak ${fmt(total.peak)}\n`);

  out.push('Most expensive sessions:');
  for (const s of a.sessions.slice(0, 5)) {
    out.push(`  ${fmt(s.reread).padStart(7)}  ${String(s.requests).padStart(4)} turns, peak ${fmt(s.peak).padEnd(5)} ${short(s.project)}  ${s.lastTs.slice(0, 10)}`);
  }

  if (a.outputs.length) {
    out.push('\nCostliest tool outputs (size x turns it stayed in context):');
    for (const o of a.outputs) {
      out.push(`  ${fmt(o.compounded).padStart(7)}  ${fmt(o.tokens).padStart(5)} tokens x ${String(o.turnsAfter).padStart(3)} turns  ${o.what.slice(0, 70)}`);
    }
  }

  out.push(`\nToken saver: ${saverOn ? 'ON' : 'OFF (turn on: imprint saver on)'}`);
  if (!a.saver.length) out.push('  No savings recorded in this period yet.');
  for (const s of a.saver) {
    out.push(`  ${String(s.count).padStart(4)} ${(SAVER_LABELS[s.kind] ?? s.kind).padEnd(34)} ~${fmt(s.tokens)} kept out, ~${fmt(s.compounded)} with re-reads`);
  }
  if (a.saver.length) {
    const sum = a.saver.reduce((n, s) => n + s.compounded, 0);
    out.push(`  Estimated total saved: ~${fmt(sum)} tokens`);
  }
  out.push('\nToken counts for sessions come from the agent\'s own usage data. Tool-output and savings figures are estimates (4 chars per token).');
  return out.join('\n');
}
