import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import type { SaverConfig } from './config.ts';
import type { Db } from './db.ts';
import { isNarrowed } from './learn.ts';
import { ingrainHome } from './paths.ts';
import { ingest } from './store.ts';

/**
 * Token saver: keeps large or repeated content out of the agent's context.
 *
 * Everything that enters a session is re-read on every later turn, so the
 * saver prefers actions that cost no extra turn: capping a read before it
 * runs (updatedInput) and trimming huge output after it runs
 * (updatedToolOutput). It only denies a call for duplicate reads, where the
 * agent already has the content and has nothing to retry.
 */

export interface ToolHookInput {
  session_id?: string;
  cwd?: string;
  permission_mode?: string;
  tool_name?: string;
  tool_input?: Record<string, any>;
  tool_response?: unknown;
  tool_use_id?: string;
}

type HookOutput = { hookSpecificOutput: Record<string, unknown> } | null;

const BINARY = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.pdf', '.ipynb', '.ico', '.zip']);
export const CHARS_PER_TOKEN = 4;
const tokens = (chars: number) => Math.round(chars / CHARS_PER_TOKEN);
const kTokens = (chars: number) => `~${Math.max(1, Math.round(tokens(chars) / 1000))}k tokens`;

function rangeKey(input: Record<string, any>): string {
  return `${input.offset ?? 0}:${input.limit ?? 0}`;
}

function logEvent(db: Db, input: ToolHookInput, kind: string, detail: string, savedChars: number): void {
  db.prepare(
    `INSERT INTO saver_events (ts, session_id, project, kind, detail, saved_chars) VALUES (?, ?, ?, ?, ?, ?)`,
  ).run(new Date().toISOString(), input.session_id ?? null, input.cwd ?? null, kind, detail, Math.max(0, Math.round(savedChars)));
}

/** Forget reads when the agent's context was reset (/clear, /compact). */
export function resetReads(db: Db, sessionId: string | undefined): void {
  if (sessionId) db.prepare(`DELETE FROM reads WHERE session_id = ?`).run(sessionId);
}

// ---------------------------------------------------------------- PreToolUse

export function preToolUse(db: Db, cfg: SaverConfig, input: ToolHookInput): HookOutput {
  if (!cfg.enabled || input.tool_name !== 'Read') return null;
  const ti = input.tool_input ?? {};
  const file = ti.file_path;
  if (typeof file !== 'string' || BINARY.has(extname(file).toLowerCase()) || ti.pages) return null;
  let st;
  try {
    st = statSync(file);
  } catch {
    return null; // let the tool report the error
  }
  if (!st.isFile()) return null;

  // 1. Duplicate read of an unchanged file.
  if (cfg.duplicateReads !== 'off' && st.size >= cfg.dupMinChars && input.session_id) {
    const prev = db
      .prepare(
        `SELECT ts FROM reads WHERE session_id = ? AND file = ? AND mtime = ? AND size = ?
           AND (range_key = ? OR range_key = '0:0') LIMIT 1`,
      )
      .get(input.session_id, file, st.mtimeMs, st.size, rangeKey(ti)) as { ts: string } | undefined;
    if (prev) {
      const msg =
        `ingrain token saver: ${file} has not changed since you read it earlier in this session, ` +
        `so its content is already in your context. Use that instead of reading it again ` +
        `(this avoids re-sending ${kTokens(st.size)}).`;
      if (cfg.duplicateReads === 'block') {
        logEvent(db, input, 'duplicate_read', file, st.size);
        return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: msg } };
      }
      return { hookSpecificOutput: { hookEventName: 'PreToolUse', additionalContext: msg } };
    }
  }

  // 2. Whole-file read of a big file: read the first N lines instead.
  if (cfg.capReads && ti.limit == null && ti.offset == null && st.size > cfg.capReadBytes) {
    let lines = 0;
    try {
      const text = readFileSync(file, 'utf8');
      for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) === 10) lines++;
    } catch {
      return null;
    }
    if (lines <= cfg.capReadLines) return null; // few, very long lines: capping by lines won't help
    const shownChars = (st.size * cfg.capReadLines) / lines;
    const note =
      `ingrain token saver: ${file} is ${lines} lines (${kTokens(st.size)}). Only lines 1-${cfg.capReadLines} were read. ` +
      `Use Grep to find what you need, then Read with offset/limit for that part.`;
    logEvent(db, input, 'capped_read', file, st.size - shownChars);
    if (input.permission_mode?.toLowerCase().includes('auto')) {
      // Auto mode may reject calls whose input a hook changed, so ask for the narrower call instead.
      return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: note } };
    }
    return {
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: 'allow',
        permissionDecisionReason: 'ingrain token saver capped a large read',
        updatedInput: { ...ti, limit: cfg.capReadLines },
        additionalContext: note,
      },
    };
  }
  return null;
}

// --------------------------------------------------------------- PostToolUse

function trimText(text: string, keep: number): string {
  if (text.length <= keep) return text;
  const head = Math.floor(keep * 0.4);
  const tail = keep - head;
  return `${text.slice(0, head)}\n…\n${text.slice(-tail)}`;
}

export function postToolUse(db: Db, cfg: SaverConfig, input: ToolHookInput): HookOutput {
  if (!cfg.enabled) return null;
  const ti = input.tool_input ?? {};

  if (input.tool_name === 'Read') {
    // Remember successful reads so a later identical read can be skipped.
    if (typeof input.tool_response === 'string' || !input.session_id || typeof ti.file_path !== 'string') return null;
    try {
      const st = statSync(ti.file_path);
      db.prepare(
        `INSERT INTO reads (session_id, file, range_key, mtime, size, ts) VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(session_id, file, range_key) DO UPDATE SET mtime = excluded.mtime, size = excluded.size, ts = excluded.ts`,
      ).run(input.session_id, ti.file_path, rangeKey(ti), st.mtimeMs, st.size, new Date().toISOString());
    } catch {
      // file vanished
    }
    return null;
  }

  if (input.tool_name !== 'Bash' || !cfg.trimOutputs) return null;
  const r = input.tool_response;
  if (!r || typeof r !== 'object') return null;
  const resp = r as Record<string, unknown>;
  const stdout = typeof resp.stdout === 'string' ? resp.stdout : '';
  const stderr = typeof resp.stderr === 'string' ? resp.stderr : '';
  // Claude Code saves very large output to a file itself and shows the agent a short preview.
  const persisted = typeof resp.persistedOutputPath === 'string';
  const total = persisted && typeof resp.persistedOutputSize === 'number'
    ? resp.persistedOutputSize
    : stdout.length + stderr.length;
  if (total <= cfg.trimOutputChars) return null;

  const command = typeof ti.command === 'string' ? ti.command : '';
  // Learn: a command that floods the context becomes a candidate rule (needs repetition + approval).
  if (command && !isNarrowed(command) && input.tool_use_id) {
    ingest(db, [{
      source: 'ingrain-saver', externalId: input.tool_use_id, kind: 'noisy_output',
      sessionId: input.session_id ?? '', project: input.cwd ?? null,
      timestamp: new Date().toISOString(), text: command, context: String(total),
    }]);
  }

  if (persisted) return null; // already handled by the agent: don't trim on top of it

  // Keep the full output on disk so nothing is lost.
  const dir = join(ingrainHome(), 'outputs', (input.session_id ?? 'unknown').replace(/[^\w-]/g, '_'));
  const file = join(dir, `${(input.tool_use_id ?? String(Date.now())).replace(/[^\w-]/g, '_')}.txt`);
  try {
    mkdirSync(dir, { recursive: true });
    writeFileSync(file, `$ ${command}\n\n--- stdout ---\n${stdout}\n--- stderr ---\n${stderr}\n`);
  } catch {
    return null; // never trim what we could not save
  }

  const outKeep = stderr.length ? Math.floor(cfg.trimKeepChars * 0.75) : cfg.trimKeepChars;
  const errKeep = cfg.trimKeepChars - outKeep;
  const newStdout = trimText(stdout, outKeep);
  const newStderr = trimText(stderr, errKeep);
  const kept = newStdout.length + newStderr.length;
  const note =
    `ingrain token saver: this output was ${total.toLocaleString('en-US')} chars (${kTokens(total)}), ` +
    `so only the start and end were kept. The full output is saved at ${file}. ` +
    `Search it with grep or read parts of it if you need more.`;
  logEvent(db, input, 'trimmed_output', command.slice(0, 200), total - kept);
  return {
    hookSpecificOutput: {
      hookEventName: 'PostToolUse',
      additionalContext: note,
      updatedToolOutput: { ...resp, stdout: newStdout, stderr: newStderr },
    },
  };
}
