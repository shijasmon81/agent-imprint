import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { installClaudeHooks, installedHooks, uninstallClaudeHooks } from '../src/install.ts';

// A copy of a real settings file shape: no hooks, a few user preferences.
const USER_SETTINGS = { attribution: { commit: '', pr: '' }, includeCoAuthoredBy: false, theme: 'dark' };

function claudeHomeWith(content: string | null): string {
  const home = mkdtempSync(join(tmpdir(), 'wont-claude-'));
  if (content !== null) writeFileSync(join(home, 'settings.json'), content);
  process.env.WONT_CLAUDE_HOME = home;
  return home;
}

const read = (home: string) => JSON.parse(readFileSync(join(home, 'settings.json'), 'utf8'));
const backups = (home: string) => readdirSync(home).filter((f) => f.includes('wont-backup'));

test('install then uninstall gives back exactly the original settings', () => {
  const home = claudeHomeWith(JSON.stringify(USER_SETTINGS, null, 2));
  const r = installClaudeHooks();
  const installed = read(home);
  assert.equal(installed.theme, 'dark', 'user settings kept');
  assert.deepEqual(Object.keys(installed.hooks).sort(), ['PostToolUse', 'PreToolUse', 'SessionStart', 'Stop', 'UserPromptSubmit']);
  assert.deepEqual(JSON.parse(readFileSync(r.backup!, 'utf8')), USER_SETTINGS, 'backup is the untouched original');

  const u = uninstallClaudeHooks();
  assert.equal(u.removed, 5);
  assert.deepEqual(read(home), USER_SETTINGS, 'byte-for-byte semantic round trip, no empty hooks key left');
  assert.equal(uninstallClaudeHooks().removed, 0, 'second uninstall is a no-op');
});

test("uninstall keeps the user's own hooks", () => {
  const mine = { matcher: 'Bash', hooks: [{ type: 'command', command: 'my-linter.sh' }] };
  const home = claudeHomeWith(JSON.stringify({ hooks: { PreToolUse: [mine] } }));
  installClaudeHooks();
  assert.equal(read(home).hooks.PreToolUse.length, 2);
  uninstallClaudeHooks();
  assert.deepEqual(read(home), { hooks: { PreToolUse: [mine] } });
});

test('reinstalling never overwrites an earlier backup and never duplicates hooks', () => {
  const home = claudeHomeWith(JSON.stringify(USER_SETTINGS));
  installClaudeHooks();
  installClaudeHooks();
  assert.equal(backups(home).length, 2);
  assert.equal(read(home).hooks.Stop.length, 1);
  assert.ok(backups(home).some((b) => JSON.stringify(JSON.parse(readFileSync(join(home, b), 'utf8'))) === JSON.stringify(USER_SETTINGS)));
});

test('an invalid settings file is left completely untouched', () => {
  const broken = '{ "theme": "dark", oops';
  const home = claudeHomeWith(broken);
  assert.throws(() => installClaudeHooks(), /not valid JSON/);
  assert.equal(readFileSync(join(home, 'settings.json'), 'utf8'), broken);
  assert.equal(backups(home).length, 0);
  assert.equal(readdirSync(home).length, 1, 'no temp files left behind');
});

test('no settings file yet: install creates one, uninstall leaves an empty object', () => {
  const home = claudeHomeWith(null);
  assert.equal(installClaudeHooks().backup, null);
  assert.equal(installedHooks().events.length, 5);
  uninstallClaudeHooks();
  assert.deepEqual(read(home), {});
});

test('doctor-style check spots hooks pointing at a deleted install', () => {
  const ghost = { hooks: [{ type: 'command', command: '"/usr/bin/node" --no-warnings "/gone/wont/dist/cli.js" hook stop' }] };
  claudeHomeWith(JSON.stringify({ hooks: { Stop: [ghost] } }));
  assert.deepEqual(installedHooks().missingScripts, ['/gone/wont/dist/cli.js']);
});

test('kill switch: a disabled wont prints nothing, even with the saver on', () => {
  const home = mkdtempSync(join(tmpdir(), 'wont-kill-'));
  const cli = join(import.meta.dirname, '..', 'src', 'cli.ts');
  const run = (args: string[], input = '', env: Record<string, string> = {}) =>
    execFileSync(process.execPath, ['--no-warnings', cli, ...args], {
      input, env: { ...process.env, WONT_HOME: home, ...env }, encoding: 'utf8',
    });
  const big = join(home, 'big.txt');
  writeFileSync(big, 'line\n'.repeat(50_000));
  const call = JSON.stringify({ session_id: 's', tool_name: 'Read', tool_input: { file_path: big } });

  run(['saver', 'on']);
  assert.match(run(['hook', 'pre-tool'], call), /updatedInput/, 'enabled: saver acts');
  assert.equal(run(['hook', 'pre-tool'], call, { WONT_DISABLE: '1' }), '', 'env kill switch');
  run(['disable']);
  assert.equal(run(['hook', 'pre-tool'], call), '', 'config kill switch');
  run(['enable']);
  assert.match(run(['hook', 'pre-tool'], call), /updatedInput/);
  assert.equal(run(['hook', 'pre-tool'], 'not json at all'), '', 'garbage input: silent, exit 0');
});

test('data from the imprint name moves to wont once, and never overwrites', async () => {
  const { migrateLegacyHome } = await import('../src/paths.ts');
  const { existsSync, mkdirSync } = await import('node:fs');
  const root = mkdtempSync(join(tmpdir(), 'wont-migrate-'));
  const legacy = join(root, '.imprint');
  const home = join(root, '.wont');
  mkdirSync(legacy);
  writeFileSync(join(legacy, 'imprint.db'), 'db');
  writeFileSync(join(legacy, 'imprint.db-wal'), 'wal');
  writeFileSync(join(legacy, 'config.json'), '{}');

  assert.equal(migrateLegacyHome(legacy, home), true);
  assert.equal(readFileSync(join(home, 'wont.db'), 'utf8'), 'db');
  assert.equal(readFileSync(join(home, 'wont.db-wal'), 'utf8'), 'wal');
  assert.ok(existsSync(join(home, 'config.json')));
  assert.ok(!existsSync(legacy));

  mkdirSync(legacy);
  assert.equal(migrateLegacyHome(legacy, home), false, 'an existing wont folder is never overwritten');
  assert.ok(existsSync(legacy));
});

test('status line: added alongside user settings, never replaces someone else\'s unless forced, removable', async () => {
  const { installStatusLine, removeStatusLine } = await import('../src/install.ts');
  const home = claudeHomeWith(JSON.stringify(USER_SETTINGS));
  installStatusLine();
  assert.match(read(home).statusLine.command, /statusline$/);
  assert.equal(read(home).theme, 'dark');
  installStatusLine(); // reinstalling ours is fine
  assert.equal(removeStatusLine().removed, true);
  assert.deepEqual(read(home), USER_SETTINGS);

  const theirs = { type: 'command', command: 'my-status.sh' };
  const home2 = claudeHomeWith(JSON.stringify({ statusLine: theirs }));
  assert.throws(() => installStatusLine(), /already have a status line/);
  assert.deepEqual(read(home2).statusLine, theirs, 'untouched');
  assert.deepEqual(installStatusLine(true).replaced, theirs);
  assert.equal(removeStatusLine().removed, true);
  assert.equal(removeStatusLine().removed, false);
});

test('status line: someone else\'s command ending in "statusline" is never treated as ours', async () => {
  const { installStatusLine, removeStatusLine } = await import('../src/install.ts');
  for (const command of ['~/.claude/statusline', 'bash ~/bin/statusline', 'node "/x/other-tool.js" statusline']) {
    const home = claudeHomeWith(JSON.stringify({ statusLine: { type: 'command', command } }));
    assert.throws(() => installStatusLine(), /already have a status line/, command);
    assert.equal(removeStatusLine().removed, false, command);
    assert.equal(read(home).statusLine.command, command);
  }
});

test('Homebrew\'s versioned node path is replaced by its stable link', async () => {
  const { stableNode } = await import('../src/install.ts');
  const prefix = mkdtempSync(join(tmpdir(), 'brew-'));
  const { mkdirSync } = await import('node:fs');
  mkdirSync(join(prefix, 'bin'));
  writeFileSync(join(prefix, 'bin', 'node'), '');
  assert.equal(stableNode(`${prefix}/Cellar/node/25.2.1/bin/node`), `${prefix}/bin/node`);
  assert.equal(stableNode(`${prefix}/Cellar/node@22/22.1.0/bin/node`), `${prefix}/bin/node`);
  assert.equal(stableNode('/usr/local/bin/node'), '/usr/local/bin/node');
  assert.equal(stableNode('/nowhere/Cellar/node/25.2.1/bin/node'), '/nowhere/Cellar/node/25.2.1/bin/node', 'no stable link: keep the real path');
});

test('codex: hooks merge into ~/.codex/hooks.json beside the user\'s own, and come back out cleanly', async () => {
  const { installCodexHooks, uninstallCodexHooks } = await import('../src/install.ts');
  const home = mkdtempSync(join(tmpdir(), 'codex-'));
  process.env.CODEX_HOME = home;
  const mine = { description: 'team hooks', hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'policy.sh' }] }] } };
  writeFileSync(join(home, 'hooks.json'), JSON.stringify(mine));

  installCodexHooks();
  const after = JSON.parse(readFileSync(join(home, 'hooks.json'), 'utf8'));
  assert.deepEqual(Object.keys(after.hooks).sort(), ['PreToolUse', 'SessionStart', 'UserPromptSubmit']);
  assert.match(after.hooks.SessionStart[0].hooks[0].command, /hook session-start$/);
  assert.equal(after.hooks.Stop, undefined, 'no Stop hook: Codex requires JSON output there');
  installCodexHooks();
  assert.equal(JSON.parse(readFileSync(join(home, 'hooks.json'), 'utf8')).hooks.SessionStart.length, 1, 'reinstall does not duplicate');

  assert.equal(uninstallCodexHooks().removed, 2);
  assert.deepEqual(JSON.parse(readFileSync(join(home, 'hooks.json'), 'utf8')), mine);

  const fresh = mkdtempSync(join(tmpdir(), 'codex-new-'));
  process.env.CODEX_HOME = join(fresh, 'not-yet');
  installCodexHooks();
  assert.ok(JSON.parse(readFileSync(join(fresh, 'not-yet', 'hooks.json'), 'utf8')).hooks.UserPromptSubmit, 'creates ~/.codex when missing');
  delete process.env.CODEX_HOME;
});

test('codex hook input (same field names as Claude Code) gets rules as additional context', async () => {
  const { openDb } = await import('../src/db.ts');
  const { sessionStartHook } = await import('../src/hook.ts');
  const { rememberRule } = await import('../src/store.ts');
  const { DEFAULT_CONFIG } = await import('../src/config.ts');
  const db = openDb(':memory:');
  rememberRule(db, 'use pnpm for installs');
  // As documented for Codex: session_id, transcript_path (may be null), cwd, hook_event_name, model, source.
  const input = { session_id: 'thr_1', transcript_path: null, cwd: '/w', hook_event_name: 'SessionStart', model: 'gpt-x', source: 'startup' };
  const out = JSON.parse(sessionStartHook(db, JSON.stringify(input), structuredClone(DEFAULT_CONFIG)));
  assert.equal(out.hookSpecificOutput.hookEventName, 'SessionStart');
  assert.match(out.hookSpecificOutput.additionalContext, /- Use pnpm for installs/);
});

test('data from the ingrain name moves to wont too, database renamed', async () => {
  const { migrateLegacyHome } = await import('../src/paths.ts');
  const { existsSync, mkdirSync } = await import('node:fs');
  const root = mkdtempSync(join(tmpdir(), 'wont-from-ingrain-'));
  const legacy = join(root, '.ingrain');
  mkdirSync(legacy);
  writeFileSync(join(legacy, 'ingrain.db'), 'db');
  assert.equal(migrateLegacyHome(legacy, join(root, '.wont'), 'ingrain.db'), true);
  assert.equal(readFileSync(join(root, '.wont', 'wont.db'), 'utf8'), 'db');
  assert.ok(!existsSync(legacy));
});

test('status line from a plugin install survives plugin updates (no version in the path)', async () => {
  const { statusLineCommand, installStatusLine, removeStatusLine } = await import('../src/install.ts');
  const cmd = statusLineCommand('/Users/x/.claude/plugins/cache/wont/wont/1.0.0-beta.1/dist/cli.js');
  assert.doesNotMatch(cmd, /1\.0\.0-beta\.1/);
  assert.match(cmd, /\$\(ls -td "\/Users\/x\/\.claude\/plugins\/cache\/wont\/wont"\/\*\/dist\/cli\.js 2>\/dev\/null \| head -1\)/);
  assert.equal(statusLineCommand('/opt/homebrew/bin/wont').includes('"/opt/homebrew/bin/wont"'), true, 'a linked CLI keeps its path');

  const home = claudeHomeWith(JSON.stringify({ statusLine: { type: 'command', command: cmd, padding: 0 } }));
  assert.equal(removeStatusLine().removed, true, 'the plugin form is recognised as ours');
  installStatusLine();
  assert.ok(read(home).statusLine);
});
