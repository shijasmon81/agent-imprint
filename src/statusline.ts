import { hooksEnabled, type Config } from './config.ts';
import type { Db } from './db.ts';
import { contextTokensFromFile } from './session.ts';
import { rulesForProject } from './store.ts';

/**
 * One line for Claude Code's status bar, so the cost of a long session is
 * visible while it grows instead of only in a later audit:
 *
 *   ingrain · ctx 312k, re-sent every turn · /clear keeps your progress · 3 rules · saved ~40k
 *
 * Runs on every status refresh, so it only reads the end of the transcript.
 */

const DIM = '\x1b[2m';
const WARN = '\x1b[33m';
const RESET = '\x1b[0m';

const k = (n: number) => (n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1)}M` : `${Math.round(n / 1000)}k`);

export function statusLine(db: Db, stdin: string, cfg: Config): string {
  if (!hooksEnabled(cfg)) return ''; // honours INGRAIN_DISABLE=1 like the hooks
  let input: { session_id?: string; transcript_path?: string; cwd?: string; workspace?: { current_dir?: string } } = {};
  try {
    input = JSON.parse(stdin || '{}');
  } catch {
    // no input: still show the name
  }
  const parts = ['ingrain'];

  const ctx = contextTokensFromFile(input.transcript_path);
  if (ctx) {
    const warnAt = cfg.saver.contextWarnTokens;
    if (cfg.saver.enabled && ctx >= warnAt) {
      parts.push(`${WARN}ctx ${k(ctx)}, re-sent every turn${RESET}${DIM}`);
      parts.push(cfg.saver.handoff !== 'off' ? '/clear keeps your progress' : '/clear or /compact to cut it');
    } else {
      parts.push(`ctx ${k(ctx)}`);
    }
  }

  const cwd = input.workspace?.current_dir ?? input.cwd;
  if (cwd) {
    const n = rulesForProject(db, cwd, 1000, cfg.profile.mode).length;
    if (n) parts.push(`${n} rule${n === 1 ? '' : 's'}`);
  }

  if (input.session_id) {
    const row = db
      .prepare(`SELECT COALESCE(SUM(saved_chars), 0) AS chars FROM saver_events WHERE session_id = ?`)
      .get(input.session_id) as { chars: number };
    const tokens = Math.round(row.chars / 4);
    if (tokens >= 1000) parts.push(`saved ~${k(tokens)}`);
  }

  return `${DIM}${parts.join(' · ')}${RESET}`;
}
