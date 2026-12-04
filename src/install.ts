import { copyFileSync, existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { HookName } from './hook.ts';
import { claudeHome } from './paths.ts';

type HookEntry = { matcher?: string; hooks: { type: 'command'; command: string; timeout?: number }[] };
type Settings = { hooks?: Record<string, HookEntry[]>; [k: string]: unknown };

const IMPRINT_HOOK = /\bhook (prompt|stop|session-start|pre-tool|post-tool)$/;
const isImprint = (e: HookEntry) => e.hooks?.some((h) => IMPRINT_HOOK.test(h.command)) ?? false;

/** The shell command Claude Code should run for a given imprint hook. */
export function hookCommand(event: HookName): string {
  const script = process.argv[1]!;
  return `"${process.execPath}" --no-warnings "${script}" hook ${event}`;
}

const entry = (event: HookName, matcher?: string): HookEntry => ({
  ...(matcher ? { matcher } : {}),
  hooks: [{ type: 'command', command: hookCommand(event), timeout: 10 }],
});

/**
 * All hooks are installed once. Token-saver hooks check `imprint saver on|off`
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

/** Remove every imprint hook, dropping events and the hooks key if they end up empty. */
export function removeHooks(settings: Settings): { settings: Settings; removed: number } {
  if (!settings.hooks) return { settings, removed: 0 };
  let removed = 0;
  const hooks: Record<string, HookEntry[]> = {};
  for (const [event, entries] of Object.entries(settings.hooks)) {
    const kept = entries.filter((e) => !isImprint(e));
    removed += entries.length - kept.length;
    if (kept.length) hooks[event] = kept;
  }
  const { hooks: _old, ...rest } = settings;
  return { settings: Object.keys(hooks).length ? { ...rest, hooks } : rest, removed };
}

/** Merge imprint's hooks into settings, replacing any earlier imprint entries. */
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
  let dest = `${path}.imprint-backup-${stamp}`;
  for (let n = 1; existsSync(dest); n++) dest = `${path}.imprint-backup-${stamp}-${n}`; // never overwrite
  copyFileSync(path, dest);
  return dest;
}

/** Write via a temp file + rename, so a crash can never leave a half-written settings file. */
function writeAtomic(path: string, settings: Settings): void {
  const text = JSON.stringify(settings, null, 2) + '\n';
  JSON.parse(text); // sanity check before replacing anything
  const tmp = `${path}.imprint-tmp-${process.pid}`;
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

/** Whether imprint is installed as a Claude Code plugin, and enabled. */
export function pluginStatus(): { key: string; enabled: boolean } | null {
  try {
    const enabled = (readSettings(settingsPath()).enabledPlugins ?? {}) as Record<string, boolean>;
    const key = Object.keys(enabled).find((k) => k.startsWith('imprint@'));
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
    for (const e of entries.filter(isImprint)) {
      events.push(event);
      for (const h of e.hooks) {
        const script = /"([^"]+\.(?:js|ts))"/.exec(h.command)?.[1];
        if (script && !existsSync(script)) missing.add(script);
      }
    }
  }
  return { path, events, missingScripts: [...missing] };
}
