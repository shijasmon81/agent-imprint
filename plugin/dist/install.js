import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { claudeHome, codexHome } from './paths.js';
const INGRAIN_HOOK = /\bhook (prompt|stop|session-start|pre-tool|post-tool)$/;
const isIngrain = (e) => e.hooks?.some((h) => INGRAIN_HOOK.test(h.command)) ?? false;
/** The shell command Claude Code should run for a given ingrain hook. */
export function hookCommand(event) {
    return `"${stableNode()}" --no-warnings "${process.argv[1]}" hook ${event}`;
}
/**
 * The Node binary to write into settings. An absolute path works even where
 * Claude Code's PATH has no node (the desktop app starts without a login
 * shell). Homebrew's versioned path (.../Cellar/node/25.2.1/bin/node) breaks
 * on the next upgrade, so its stable link (<prefix>/bin/node) is used instead.
 */
export function stableNode(execPath = process.execPath) {
    const m = /^(.*)\/Cellar\/node(?:@[\d.]+)?\/[^/]+\/bin\/node$/.exec(execPath);
    return m && existsSync(`${m[1]}/bin/node`) ? `${m[1]}/bin/node` : execPath;
}
const entry = (event, matcher) => ({
    ...(matcher ? { matcher } : {}),
    hooks: [{ type: 'command', command: hookCommand(event), timeout: 10 }],
});
/**
 * All hooks are installed once. Token-saver hooks check `ingrain saver on|off`
 * at run time, so toggling never requires editing settings again.
 */
export function claudeHookConfig() {
    return {
        SessionStart: [entry('session-start')],
        UserPromptSubmit: [entry('prompt')],
        PreToolUse: [entry('pre-tool', 'Read')],
        PostToolUse: [entry('post-tool', 'Read|Bash')],
        Stop: [entry('stop')],
    };
}
/** Remove every ingrain hook, dropping events and the hooks key if they end up empty. */
export function removeHooks(settings) {
    if (!settings.hooks)
        return { settings, removed: 0 };
    let removed = 0;
    const hooks = {};
    for (const [event, entries] of Object.entries(settings.hooks)) {
        const kept = entries.filter((e) => !isIngrain(e));
        removed += entries.length - kept.length;
        if (kept.length)
            hooks[event] = kept;
    }
    const { hooks: _old, ...rest } = settings;
    return { settings: Object.keys(hooks).length ? { ...rest, hooks } : rest, removed };
}
/** Merge ingrain's hooks into settings, replacing any earlier ingrain entries. */
export function mergeHooks(settings, add) {
    const hooks = { ...(removeHooks(settings).settings.hooks ?? {}) };
    for (const [event, entries] of Object.entries(add))
        hooks[event] = [...(hooks[event] ?? []), ...entries];
    return { ...settings, hooks };
}
function settingsPath() {
    return join(claudeHome(), 'settings.json');
}
function readSettings(path) {
    if (!existsSync(path))
        return {};
    const text = readFileSync(path, 'utf8');
    try {
        return JSON.parse(text);
    }
    catch {
        // Never touch a file we cannot understand.
        throw new Error(`${path} is not valid JSON; leaving it unchanged`);
    }
}
/** Timestamped backup: every install/uninstall keeps its own copy, none is ever overwritten. */
function backup(path) {
    if (!existsSync(path))
        return null;
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    let dest = `${path}.ingrain-backup-${stamp}`;
    for (let n = 1; existsSync(dest); n++)
        dest = `${path}.ingrain-backup-${stamp}-${n}`; // never overwrite
    copyFileSync(path, dest);
    return dest;
}
/** Write via a temp file + rename, so a crash can never leave a half-written settings file. */
function writeAtomic(path, settings) {
    const text = JSON.stringify(settings, null, 2) + '\n';
    JSON.parse(text); // sanity check before replacing anything
    const tmp = `${path}.ingrain-tmp-${process.pid}`;
    writeFileSync(tmp, text);
    renameSync(tmp, path);
}
export function installClaudeHooks() {
    const path = settingsPath();
    const settings = readSettings(path);
    const b = backup(path);
    writeAtomic(path, mergeHooks(settings, claudeHookConfig()));
    return { path, backup: b };
}
export function uninstallClaudeHooks() {
    const path = settingsPath();
    const { settings, removed } = removeHooks(readSettings(path));
    if (!removed)
        return { path, removed, backup: null };
    const b = backup(path);
    writeAtomic(path, settings);
    return { path, removed, backup: b };
}
/** Whether ingrain is installed as a Claude Code plugin, and enabled. */
export function pluginStatus() {
    try {
        const enabled = (readSettings(settingsPath()).enabledPlugins ?? {});
        const key = Object.keys(enabled).find((k) => k.startsWith('ingrain@'));
        return key ? { key, enabled: enabled[key] === true } : null;
    }
    catch {
        return null;
    }
}
/** What is installed right now, and whether the hook commands still point at real files. */
export function installedHooks() {
    const path = settingsPath();
    let settings = {};
    try {
        settings = readSettings(path);
    }
    catch {
        return { path, events: [], missingScripts: [] };
    }
    const events = [];
    const missing = new Set();
    for (const [event, entries] of Object.entries(settings.hooks ?? {})) {
        for (const e of entries.filter(isIngrain)) {
            events.push(event);
            for (const h of e.hooks) {
                const script = /"([^"]+\.(?:js|ts))"/.exec(h.command)?.[1];
                if (script && !existsSync(script))
                    missing.add(script);
            }
        }
    }
    return { path, events, missingScripts: [...missing] };
}
/** The status line command, pointing at this install's CLI so it works without ingrain on PATH. */
export function statusLineCommand() {
    return `"${stableNode()}" --no-warnings "${process.argv[1]}" statusline`;
}
/** Only ingrain's own command: `"<node>" --no-warnings "<.../ingrain or .../cli.js>" statusline`. */
const INGRAIN_STATUS_LINE = /--no-warnings "[^"]*(?:\/ingrain|\/cli\.js)" statusline$/;
const isIngrainStatusLine = (v) => {
    if (!v || typeof v !== 'object')
        return false;
    const command = String(v.command ?? '');
    return command === statusLineCommand() || INGRAIN_STATUS_LINE.test(command);
};
/**
 * Show ingrain's line in Claude Code's status bar. A status line someone else
 * set up is never replaced unless `force` is given; a backup is kept either way.
 */
export function installStatusLine(force = false) {
    const path = settingsPath();
    const settings = readSettings(path);
    const current = settings.statusLine;
    if (current && !isIngrainStatusLine(current) && !force) {
        throw new Error(`Your settings already have a status line (${JSON.stringify(current)}). ` +
            'Keep it, or replace it with: ingrain statusline install --force (a backup is kept).');
    }
    const b = backup(path);
    writeAtomic(path, { ...settings, statusLine: { type: 'command', command: statusLineCommand(), padding: 0 } });
    return { path, backup: b, replaced: current && !isIngrainStatusLine(current) ? current : null };
}
export function removeStatusLine() {
    const path = settingsPath();
    const settings = readSettings(path);
    if (!isIngrainStatusLine(settings.statusLine))
        return { path, removed: false, backup: null };
    const b = backup(path);
    const { statusLine: _, ...rest } = settings;
    writeAtomic(path, rest);
    return { path, removed: true, backup: b };
}
/**
 * Codex runs the same kind of lifecycle hooks, with the same input fields and
 * the same way of adding context, so ingrain's handlers work unchanged for:
 * - SessionStart: approved rules, procedures and the handoff note;
 * - UserPromptSubmit: the offers to remember a preference or suggest a role.
 * Not installed: Stop (Codex requires JSON output there; ingrain's learning
 * reads Claude Code transcripts) and the token saver (its Read/Bash handling
 * follows Claude Code's tools). Codex skips new hooks until the person trusts
 * them in /hooks.
 */
export function codexHookConfig() {
    return { SessionStart: [entry('session-start')], UserPromptSubmit: [entry('prompt')] };
}
function codexHooksPath() {
    return join(codexHome(), 'hooks.json');
}
export function installCodexHooks() {
    const path = codexHooksPath();
    const settings = readSettings(path);
    const b = backup(path);
    mkdirSync(codexHome(), { recursive: true });
    const description = settings.description ?? 'Lifecycle hooks (ingrain adds its own; your entries are kept).';
    writeAtomic(path, mergeHooks({ description, ...settings }, codexHookConfig()));
    return { path, backup: b };
}
export function uninstallCodexHooks() {
    const path = codexHooksPath();
    const { settings, removed } = removeHooks(readSettings(path));
    if (!removed)
        return { path, removed, backup: null };
    const b = backup(path);
    writeAtomic(path, settings);
    return { path, removed, backup: b };
}
