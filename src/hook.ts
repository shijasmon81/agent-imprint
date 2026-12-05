import { existsSync } from 'node:fs';
import { loadConfig, type Config } from './config.ts';
import type { Db } from './db.ts';
import { rememberOffer, roleOffer } from './offer.ts';
import { availableProcedures, procedureIndex } from './procedures.ts';
import { handoffFor, previousSession } from './handoff.ts';
import { postToolUse, preToolUse, resetReads, type ToolHookInput } from './saver.ts';
import { contextTokensFromFile, touchSession } from './session.ts';
import { rulesForProject, scan } from './store.ts';

/**
 * Claude Code hook handlers. All must be fast and must never break the
 * developer's session, so the CLI swallows errors and exits 0.
 */

interface HookInput extends ToolHookInput {
  transcript_path?: string;
  source?: string; // SessionStart: startup | resume | clear | compact | fork
  prompt?: string; // UserPromptSubmit: what the person typed
}

function parseInput(stdin: string): HookInput {
  try {
    return JSON.parse(stdin) as HookInput;
  } catch {
    return {};
  }
}

export const CONTEXT_HEADER = 'Developer preferences learned by ingrain from past sessions. Follow them:';
export const SAVER_GUIDANCE =
  'Token saver is on: everything in this session is re-sent on every turn. Search before reading, read files in ranges, ' +
  'keep command output short, and hand broad exploration to a subagent so only its conclusion lands here.';

const json = (o: unknown) => JSON.stringify(o);

/**
 * SessionStart: inject approved rules once per context (new session, after
 * /clear, after /compact), not on every prompt, where each copy would stay in
 * the history and be re-read on every later turn.
 */
export function sessionStartHook(db: Db, stdin: string, cfg: Config = loadConfig()): string {
  const input = parseInput(stdin);
  const source = input.source ?? 'startup';
  if (source === 'resume') return ''; // the resumed history already has them
  const cwd = input.cwd ?? process.cwd();
  if (source === 'clear' || source === 'compact') resetReads(db, input.session_id);
  touchSession(db, input, null);

  const parts: string[] = [];
  const rules = rulesForProject(db, cwd, 25, cfg.profile?.mode);
  if (rules.length) {
    parts.push([CONTEXT_HEADER, ...rules.map((r) => `- ${r.text}`)].join('\n'));
    db.prepare(`INSERT INTO injections (ts, session_id, project, rule_ids, chars) VALUES (?, ?, ?, ?, ?)`).run(
      new Date().toISOString(), input.session_id ?? null, cwd, rules.map((r) => r.id).join(','), parts[0]!.length,
    );
  }
  const procs = procedureIndex(availableProcedures(db, cwd, cfg.profile?.packs ?? []));
  if (procs) parts.push(procs);
  const s = cfg.saver;
  if (s.enabled) parts.push(SAVER_GUIDANCE);
  if (s.enabled && s.handoff !== 'off' && (source === 'clear' || (source === 'startup' && s.handoff === 'always'))) {
    const prev = previousSession(db, cwd, input.session_id, { maxAgeHours: s.handoffMaxAgeHours, minTokens: s.handoffMinTokens });
    const note = handoffFor(prev);
    if (note) {
      parts.push(note);
      db.prepare(`INSERT INTO saver_events (ts, session_id, project, kind, detail, saved_chars) VALUES (?, ?, ?, ?, ?, ?)`).run(
        new Date().toISOString(), input.session_id ?? null, cwd, 'handoff', prev!.session_id,
        Math.max(0, prev!.context_tokens * 4 - note.length),
      );
    }
  }
  if (!parts.length) return '';
  return json({ hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: parts.join('\n\n') } });
}

/** UserPromptSubmit: watch context size and tell the developer when a session gets expensive. */
export function promptHook(db: Db, stdin: string, cfg: Config = loadConfig()): string {
  const input = parseInput(stdin);
  const ctx = contextTokensFromFile(input.transcript_path);
  const row = touchSession(db, input, ctx);
  const out: { systemMessage?: string; hookSpecificOutput?: { hookEventName: string; additionalContext: string } } = {};

  const offers = cfg.askToRemember && input.prompt
    ? [rememberOffer(db, input.prompt, input.session_id), roleOffer(db, input.prompt, input.session_id, cfg.profile.packs)]
    : [];
  const offer = offers.filter(Boolean).join('\n\n');
  if (offer) out.hookSpecificOutput = { hookEventName: 'UserPromptSubmit', additionalContext: offer };

  const s = cfg.saver;
  if (s.enabled && row && ctx && ctx >= s.contextWarnTokens) {
    const nextWarnAt = row.warned_tokens ? row.warned_tokens + s.contextWarnStep : s.contextWarnTokens;
    if (ctx >= nextWarnAt) {
      db.prepare(`UPDATE sessions SET warned_tokens = ? WHERE session_id = ?`).run(ctx, row.session_id);
      const k = Math.round(ctx / 1000);
      const tip = s.handoff !== 'off'
        ? 'If you are switching tasks or the work is at a good checkpoint, run /clear: ingrain will carry a short handoff note into the fresh session.'
        : 'If you are switching tasks, consider /clear or /compact.';
      out.systemMessage = `ingrain: this session's context is ~${k}k tokens, and every turn re-sends all of it. ${tip}`;
    }
  }
  return Object.keys(out).length ? json(out) : '';
}

export function preToolHook(db: Db, stdin: string, cfg: Config = loadConfig()): string {
  const out = preToolUse(db, cfg.saver, parseInput(stdin));
  return out ? json(out) : '';
}

export function postToolHook(db: Db, stdin: string, cfg: Config = loadConfig()): string {
  const out = postToolUse(db, cfg.saver, parseInput(stdin));
  return out ? json(out) : '';
}

/** Stop: learn from the session that just finished a turn, and record its size. */
export function stopHook(db: Db, stdin: string): string {
  const input = parseInput(stdin);
  if (input.transcript_path && existsSync(input.transcript_path)) {
    scan(db, [input.transcript_path]);
    touchSession(db, input, contextTokensFromFile(input.transcript_path));
  }
  return '';
}

export const HOOKS = {
  'session-start': sessionStartHook,
  prompt: promptHook,
  'pre-tool': preToolHook,
  'post-tool': postToolHook,
  stop: stopHook,
} as const;
export type HookName = keyof typeof HOOKS;
