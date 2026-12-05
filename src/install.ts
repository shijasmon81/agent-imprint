import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { HookName } from './hook.ts';
import { claudeHome, codexHome } from './paths.ts';

type HookEntry = { matcher?: string; hooks: { type: 'command'; command: string; timeout?: number }[] };
type Settings = { hooks?: Record<string, HookEntry[]>; [k: string]: unknown };

const WONT_HOOK = /\bhook (prompt|stop|session-start|pre-tool|post-tool)$/;
const isWont = (e: HookEntry) => e.hooks?.some((h) => WONT_HOOK.test(h.command)) ?? false;

/** The shell command Claude Code should run for a given wont hook. */
export function hookCommand(event: HookName): string {
  return `"${stableNode()}" --no-warnings "${process.argv[1]!}" hook ${event}`;
}

/**
 * The Node binary to write into settings. An absolute path works even where
 * Claude Code's PATH has no node (the desktop app starts without a login
 * shell). Homebrew's versioned path (.../Cellar/node/25.2.1/bin/node) breaks
 * on the next upgrade, so its stable link (<prefix>/bin/node) is used instead.
 */
export function stableNode(execPath = process.execPath): string {
  const m = /^(.*)\/Cellar\/node(?:@[\d.]+)?\/[^/]+\/bin\/node$/.exec(execPath);
  return m && existsSync(`${m[1]}/bin/node`) ? `${m[1]}/bin/node` : execPath;
}

const entry = (event: HookName, matcher?: string): HookEntry => ({
  ...(matcher ? { matcher } : {}),
  hooks: [{ type: 'command', command: hookCommand(event), timeout: 10 }],
});

/**
 * All hooks are installed once. Token-saver hooks check `wont saver on|off`
 * at run time, so toggling never requires editing settings again.
 */
export function claudeHookConfig(): Record<string, HookEntry[]> {
  return {
    SessionStart: [entry('session-start')],
    UserPromptSubmit: [entry('prompt')],
    PreToolUse: [entry('pre-tool', 'Read')],
    PostToolUse: [entry('post-tool', 'Read|Bash')],
    Stop: [entry('stop')],
  };
}

/** Remove every wont hook, dropping events and the hooks key if they end up empty. */
export function removeHooks(settings: Settings): { settings: Settings; removed: number } {
  if (!settings.hooks) return { settings, removed: 0 };
  let removed = 0;
  const hooks: Record<string, HookEntry[]> = {};
  for (const [event, entries] of Object.entries(settings.hooks)) {
    const kept = entries.filter((e) => !isWont(e));
    removed += entries.length - kept.length;
    if (kept.length) hooks[event] = kept;
  }
  const { hooks: _old, ...rest } = settings;
  return { settings: Object.keys(hooks).length ? { ...rest, hooks } : rest, removed };
}

/** Merge wont's hooks into settings, replacing any earlier wont entries. */
export function mergeHooks(settings: Settings, add: Record<string, HookEntry[]>): Settings {
  const hooks = { ...(removeHooks(settings).settings.hooks ?? {}) };
  for (const [event, entries] of Object.entries(add)) hooks[event] = [...(hooks[event] ?? []), ...entries];
  return { ...settings, hooks };
}

function settingsPath(): string {
  return join(claudeHome(), 'settings.json');
}

function readSettings(path: string): Settings {
  if (!existsSync(path)) return {};
  const text = readFileSync(path, 'utf8');
  try {
    return JSON.parse(text) as Settings;
  } catch {
    // Never touch a file we cannot understand.
    throw new Error(`${path} is not valid JSON; leaving it unchanged`);
  }
}

/** Timestamped backup: every install/uninstall keeps its own copy, none is ever overwritten. */
function backup(path: string): string | null {
  if (!existsSync(path)) return null;
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  let dest = `${path}.wont-backup-${stamp}`;
  for (let n = 1; existsSync(dest); n++) dest = `${path}.wont-backup-${stamp}-${n}`; // never overwrite
  copyFileSync(path, dest);
  return dest;
}

/** Write via a temp file + rename, so a crash can never leave a half-written settings file. */
function writeAtomic(path: string, settings: Settings): void {
  const text = JSON.stringify(settings, null, 2) + '\n';
  JSON.parse(text); // sanity check before replacing anything
  const tmp = `${path}.wont-tmp-${process.pid}`;
  writeFileSync(tmp, text);
  renameSync(tmp, path);
}

export function installClaudeHooks(): { path: string; backup: string | null } {
  const path = settingsPath();
  const settings = readSettings(path);
  const b = backup(path);
  writeAtomic(path, mergeHooks(settings, claudeHookConfig()));
  return { path, backup: b };
}

export function uninstallClaudeHooks(): { path: string; removed: number; backup: string | null } {
  const path = settingsPath();
  const { settings, removed } = removeHooks(readSettings(path));
  if (!removed) return { path, removed, backup: null };
  const b = backup(path);
  writeAtomic(path, settings);
  return { path, removed, backup: b };
}

/** Whether wont is installed as a Claude Code plugin, and enabled. */
export function pluginStatus(): { key: string; enabled: boolean } | null {
  try {
    const enabled = (readSettings(settingsPath()).enabledPlugins ?? {}) as Record<string, boolean>;
    const key = Object.keys(enabled).find((k) => k.startsWith('wont@'));
    return key ? { key, enabled: enabled[key] === true } : null;
  } catch {
    return null;
  }
}

/** What is installed right now, and whether the hook commands still point at real files. */
export function installedHooks(): { path: string; events: string[]; missingScripts: string[] } {
  const path = settingsPath();
  let settings: Settings = {};
  try {
    settings = readSettings(path);
  } catch {
    return { path, events: [], missingScripts: [] };
  }
  const events: string[] = [];
  const missing = new Set<string>();
  for (const [event, entries] of Object.entries(settings.hooks ?? {})) {
    for (const e of entries.filter(isWont)) {
      events.push(event);
      for (const h of e.hooks) {
        const script = /"([^"]+\.(?:js|ts))"/.exec(h.command)?.[1];
        if (script && !existsSync(script)) missing.add(script);
      }
    }
  }
  return { path, events, missingScripts: [...missing] };
}

/**
 * The status line command, pointing at this install's CLI so it works without
 * wont on PATH. A plugin install lives in a versioned folder
 * (.../plugins/cache/wont/wont/1.0.0-beta.1/dist/cli.js) that changes with every
 * update, so then the command picks the newest installed copy at run time.
 */
export function statusLineCommand(script = process.argv[1]!): string {
  const plugin = /^(.*\/plugins\/cache\/[^/]+\/[^/]+)\/[^/]+\/dist\/cli\.js$/.exec(script);
  const cli = plugin ? `$(ls -td "${plugin[1]}"/*/dist/cli.js 2>/dev/null | head -1)` : script;
  return `"${stableNode()}" --no-warnings "${cli}" statusline`;
}

/** Only wont's own command: `"<node>" --no-warnings "<.../wont, .../cli.js or the newest plugin copy>" statusline`. */
const WONT_STATUS_LINE =
  /--no-warnings "(?:[^"]*(?:\/wont|\/cli\.js)|\$\(ls -td "[^"]*"\/\*\/dist\/cli\.js 2>\/dev\/null \| head -1\))" statusline$/;
const isWontStatusLine = (v: unknown) => {
  if (!v || typeof v !== 'object') return false;
  const command = String((v as { command?: unknown }).command ?? '');
  return command === statusLineCommand() || WONT_STATUS_LINE.test(command);
};

/**
 * Show wont's line in Claude Code's status bar. A status line someone else
 * set up is never replaced unless `force` is given; a backup is kept either way.
 */
export function installStatusLine(force = false): { path: string; backup: string | null; replaced: unknown } {
  const path = settingsPath();
  const settings = readSettings(path);
  const current = settings.statusLine;
  if (current && !isWontStatusLine(current) && !force) {
    throw new Error(
      `Your settings already have a status line (${JSON.stringify(current)}). ` +
        'Keep it, or replace it with: wont statusline install --force (a backup is kept).',
    );
  }
  const b = backup(path);
  writeAtomic(path, { ...settings, statusLine: { type: 'command', command: statusLineCommand(), padding: 0 } });
  return { path, backup: b, replaced: current && !isWontStatusLine(current) ? current : null };
}

export function removeStatusLine(): { path: string; removed: boolean; backup: string | null } {
  const path = settingsPath();
  const settings = readSettings(path);
  if (!isWontStatusLine(settings.statusLine)) return { path, removed: false, backup: null };
  const b = backup(path);
  const { statusLine: _, ...rest } = settings;
  writeAtomic(path, rest);
  return { path, removed: true, backup: b };
}

/**
 * Codex runs the same kind of lifecycle hooks, with the same input fields and
 * the same way of adding context, so wont's handlers work unchanged for:
 * - SessionStart: approved rules, procedures and the handoff note;
 * - UserPromptSubmit: the offers to remember a preference or suggest a role.
 * Not installed: Stop (Codex requires JSON output there; wont's learning
 * reads Claude Code transcripts) and the token saver (its Read/Bash handling
 * follows Claude Code's tools). Codex skips new hooks until the person trusts
 * them in /hooks.
 */
export function codexHookConfig(): Record<string, HookEntry[]> {
  return { SessionStart: [entry('session-start')], UserPromptSubmit: [entry('prompt')] };
}

function codexHooksPath(): string {
  return join(codexHome(), 'hooks.json');
}

export function installCodexHooks(): { path: string; backup: string | null } {
  const path = codexHooksPath();
  const settings = readSettings(path);
  const b = backup(path);
  mkdirSync(codexHome(), { recursive: true });
  const description = settings.description ?? 'Lifecycle hooks (wont adds its own; your entries are kept).';
  writeAtomic(path, mergeHooks({ description, ...settings }, codexHookConfig()));
  return { path, backup: b };
}

export function uninstallCodexHooks(): { path: string; removed: number; backup: string | null } {
  const path = codexHooksPath();
  const { settings, removed } = removeHooks(readSettings(path));
  if (!removed) return { path, removed, backup: null };
  const b = backup(path);
  writeAtomic(path, settings);
  return { path, removed, backup: b };
}
