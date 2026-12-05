import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { formatAudit, parseSession, runAudit } from '../src/audit.ts';
import { DEFAULT_CONFIG, setSaverOption, type Config } from '../src/config.ts';
import { openDb } from '../src/db.ts';
import { buildHandoff, readTranscriptEnds } from '../src/handoff.ts';
import { postToolHook, preToolHook, promptHook, SAVER_GUIDANCE, sessionStartHook, stopHook } from '../src/hook.ts';
import { isNarrowed, noisyKey } from '../src/learn.ts';
import { listRules } from '../src/store.ts';

process.env.WONT_HOME = mkdtempSync(join(tmpdir(), 'wont-home-'));
const dir = mkdtempSync(join(tmpdir(), 'wont-saver-'));
const on = (): Config => ({ ...structuredClone(DEFAULT_CONFIG), saver: { ...structuredClone(DEFAULT_CONFIG.saver), enabled: true } });
const j = (o: object) => JSON.stringify(o);
const parse = (s: string) => (s ? JSON.parse(s) : null);

function bigFile(name: string, lines: number, width = 60): string {
  const f = join(dir, name);
  writeFileSync(f, Array.from({ length: lines }, (_, i) => `${i} ${'x'.repeat(width)}`).join('\n') + '\n');
  return f;
}

test('saver off: every hook is a no-op', () => {
  const db = openDb(':memory:');
  const f = bigFile('off.txt', 5000);
  const cfg = structuredClone(DEFAULT_CONFIG);
  assert.equal(preToolHook(db, j({ session_id: 's', tool_name: 'Read', tool_input: { file_path: f } }), cfg), '');
  assert.equal(postToolHook(db, j({ tool_name: 'Bash', tool_input: { command: 'x' }, tool_response: { stdout: 'y'.repeat(99999) } }), cfg), '');
});

test('duplicate read of an unchanged file is skipped; a changed file is not', () => {
  const db = openDb(':memory:');
  const cfg = on();
  const f = bigFile('dup.ts', 100);
  const read = j({ session_id: 's1', cwd: dir, tool_name: 'Read', tool_input: { file_path: f } });

  assert.equal(preToolHook(db, read, cfg), '', 'first read allowed');
  postToolHook(db, j({ session_id: 's1', tool_name: 'Read', tool_input: { file_path: f }, tool_response: { file: {} } }), cfg);

  const second = parse(preToolHook(db, read, cfg));
  assert.equal(second.hookSpecificOutput.permissionDecision, 'deny');
  assert.match(second.hookSpecificOutput.permissionDecisionReason, /has not changed/);

  assert.equal(preToolHook(db, j({ session_id: 'other', tool_name: 'Read', tool_input: { file_path: f } }), cfg), '', 'other session unaffected');

  writeFileSync(f, readFileSync(f, 'utf8') + 'changed\n');
  utimesSync(f, new Date(), new Date(Date.now() + 5000));
  assert.equal(preToolHook(db, read, cfg), '', 'changed file can be re-read');
});

test('duplicate reads: warn mode allows, small files are ignored, /compact resets', () => {
  const db = openDb(':memory:');
  const cfg = on();
  const f = bigFile('warn.ts', 100);
  const small = bigFile('small.ts', 2, 5);
  for (const file of [f, small]) {
    postToolHook(db, j({ session_id: 's', tool_name: 'Read', tool_input: { file_path: file }, tool_response: {} }), cfg);
  }
  assert.equal(preToolHook(db, j({ session_id: 's', tool_name: 'Read', tool_input: { file_path: small } }), cfg), '');

  cfg.saver.duplicateReads = 'warn';
  const warn = parse(preToolHook(db, j({ session_id: 's', tool_name: 'Read', tool_input: { file_path: f } }), cfg));
  assert.equal(warn.hookSpecificOutput.permissionDecision, undefined);
  assert.match(warn.hookSpecificOutput.additionalContext, /already in your context/);

  cfg.saver.duplicateReads = 'block';
  sessionStartHook(db, j({ session_id: 's', cwd: dir, source: 'compact' }), cfg);
  assert.equal(preToolHook(db, j({ session_id: 's', tool_name: 'Read', tool_input: { file_path: f } }), cfg), '', 'context was compacted, read again');
});

test('whole-file read of a big file is capped without an extra turn', () => {
  const db = openDb(':memory:');
  const f = bigFile('huge.log', 5000);
  const out = parse(preToolHook(db, j({ session_id: 's', tool_name: 'Read', tool_input: { file_path: f } }), on()));
  assert.equal(out.hookSpecificOutput.permissionDecision, 'allow');
  assert.deepEqual(out.hookSpecificOutput.updatedInput, { file_path: f, limit: 400 });
  assert.match(out.hookSpecificOutput.additionalContext, /5000 lines/);

  const ranged = preToolHook(db, j({ session_id: 's', tool_name: 'Read', tool_input: { file_path: f, offset: 10, limit: 50 } }), on());
  assert.equal(ranged, '', 'explicit ranges are respected');

  const auto = parse(preToolHook(db, j({ session_id: 's', permission_mode: 'auto', tool_name: 'Read', tool_input: { file_path: f } }), on()));
  assert.equal(auto.hookSpecificOutput.permissionDecision, 'deny', 'auto mode: ask for a narrower call instead of rewriting');
});

test('huge shell output is trimmed, saved in full, and learned as a noisy command', () => {
  const db = openDb(':memory:');
  const cfg = on();
  const stdout = Array.from({ length: 4000 }, (_, i) => `line ${i} ok`).join('\n') + '\nFAIL at the end';
  for (const id of ['t1', 't2']) {
    const out = parse(postToolHook(db, j({
      session_id: 's', cwd: dir, tool_use_id: id, tool_name: 'Bash',
      tool_input: { command: 'npm test' },
      tool_response: { stdout, stderr: '', interrupted: false, isImage: false },
    }), cfg));
    const upd = out.hookSpecificOutput.updatedToolOutput;
    assert.ok(upd.stdout.length <= cfg.saver.trimKeepChars + 3);
    assert.ok(upd.stdout.endsWith('FAIL at the end'), 'tail kept (errors usually are at the end)');
    assert.equal(upd.interrupted, false, 'other fields preserved');
    const saved = /saved at (\S+\.txt)/.exec(out.hookSpecificOutput.additionalContext)![1]!;
    assert.ok(readFileSync(saved, 'utf8').includes('line 2000 ok'), 'full output on disk');
  }
  const rule = listRules(db).find((r) => r.text.includes('npm test'))!;
  assert.equal(rule.evidence, 2);
  assert.equal(rule.kind, 'preference', 'repeated twice: a real habit');

  const small = postToolHook(db, j({ tool_name: 'Bash', tool_input: { command: 'ls' }, tool_response: { stdout: 'a\nb' } }), cfg);
  assert.equal(small, '');
});

test('command identity and narrowing', () => {
  assert.equal(noisyKey('npm test -- --watch=false'), 'npm test');
  assert.equal(noisyKey('CI=1 npm run build && echo ok'), 'npm run build');
  assert.equal(noisyKey('python -m pytest -x'), 'python -m pytest');
  assert.equal(noisyKey('ls -la'), 'ls');
  assert.ok(isNarrowed('npm test 2>&1 | tail -50'));
  assert.ok(isNarrowed('npm test > out.txt'));
  assert.ok(!isNarrowed('npm test 2>&1'), '2>&1 is not narrowing');
});

function transcript(sessionId: string, turns: number, ctx: number): string {
  const lines = [
    { type: 'user', sessionId, cwd: '/proj', gitBranch: 'feat/x', message: { content: 'Build the login page with OAuth' } },
  ];
  for (let i = 0; i < turns; i++) {
    lines.push({
      type: 'assistant', sessionId, cwd: '/proj', requestId: `r${i}`, timestamp: `2026-12-04T10:${String(i).padStart(2, '0')}:00Z`,
      message: {
        content: i === 0
          ? [{ type: 'tool_use', id: 'big', name: 'Bash', input: { command: 'cat server.log' } }]
          : i === 1
            ? [{ type: 'tool_use', id: 'e1', name: 'Edit', input: { file_path: '/proj/src/login.tsx' } }]
            : [{ type: 'text', text: `Step ${i} done. Next: wire up the callback route.` }],
        usage: { input_tokens: 10, cache_read_input_tokens: ctx - 10, cache_creation_input_tokens: 0, output_tokens: 100 },
      },
    } as any);
    if (i === 0) {
      lines.push({ type: 'user', sessionId, message: { content: [{ type: 'tool_result', tool_use_id: 'big', content: 'z'.repeat(40_000) }] } } as any);
    }
  }
  lines.push({ type: 'user', sessionId, message: { content: 'also add a logout button' } });
  return lines.map((l) => JSON.stringify(l)).join('\n');
}

test('context warnings fire once per threshold step', () => {
  const db = openDb(':memory:');
  const cfg = on();
  const t = join(dir, 'ctx.jsonl');
  const input = j({ session_id: 'big', cwd: '/proj', transcript_path: t });
  writeFileSync(t, transcript('big', 3, 120_000));
  assert.equal(promptHook(db, input, cfg), '', 'below threshold');
  writeFileSync(t, transcript('big', 3, 160_000));
  assert.match(parse(promptHook(db, input, cfg)).systemMessage, /~160k tokens.*\/clear/);
  assert.equal(promptHook(db, input, cfg), '', 'no repeat at the same size');
  writeFileSync(t, transcript('big', 3, 270_000));
  assert.match(parse(promptHook(db, input, cfg)).systemMessage, /~270k/);
});

test('handoff note carries the thread into a fresh session after /clear', () => {
  const db = openDb(':memory:');
  const cfg = on();
  const t = join(dir, 'old.jsonl');
  writeFileSync(t, transcript('old', 5, 200_000));
  stopHook(db, j({ session_id: 'old', cwd: '/proj', transcript_path: t }));

  const note = buildHandoff(readFileSync(t, 'utf8'))!;
  assert.match(note, /Original goal: Build the login page with OAuth/);
  assert.match(note, /Latest requests:\n {2}- also add a logout button/);
  assert.match(note, /Files changed: \/proj\/src\/login.tsx/);
  assert.match(note, /Git branch: feat\/x/);
  assert.match(note, /Where it left off: Step 4 done/);

  const ctx = parse(sessionStartHook(db, j({ session_id: 'new', cwd: '/proj', source: 'clear' }), cfg)).hookSpecificOutput.additionalContext;
  assert.ok(ctx.includes(SAVER_GUIDANCE));
  assert.ok(ctx.includes('Original goal'));

  assert.ok(parse(sessionStartHook(db, j({ session_id: 'new1', cwd: '/proj', source: 'startup' }), cfg)).hookSpecificOutput.additionalContext.includes('Original goal'), "default 'always': a restart picks up the thread too");
  cfg.saver.handoff = 'clear';
  const fresh = parse(sessionStartHook(db, j({ session_id: 'new2', cwd: '/proj', source: 'startup' }), cfg)).hookSpecificOutput.additionalContext;
  assert.ok(!fresh.includes('Original goal'), "'clear': a brand-new session starts clean");
  cfg.saver.handoff = 'always';
  assert.ok(parse(sessionStartHook(db, j({ session_id: 'new3', cwd: '/proj', source: 'startup' }), cfg)).hookSpecificOutput.additionalContext.includes('Original goal'));
  assert.equal(sessionStartHook(db, j({ session_id: 'n4', cwd: '/elsewhere', source: 'clear' }), cfg).includes('Original goal'), false, 'other projects unaffected');
});

test('handoff note keeps decisions, next steps and commands still failing', () => {
  const a = (content: any[]) => ({ type: 'assistant', message: { content } });
  const u = (content: any) => ({ type: 'user', message: { content } });
  const lines = [
    u('Improve the handoff note'),
    a([{ type: 'text', text: 'We decided to make always the default.\n- Next: add tests for the note' }]),
    a([{ type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'npm test' } }]),
    u([{ type: 'tool_result', tool_use_id: 't1', is_error: true, content: 'not ok 3 - handoff default' }]),
    a([{ type: 'tool_use', id: 't2', name: 'Bash', input: { command: 'npm run typecheck' } }]),
    u([{ type: 'tool_result', tool_use_id: 't2', is_error: true, content: 'error TS2322' }]),
    a([{ type: 'tool_use', id: 't3', name: 'Bash', input: { command: 'npm run typecheck' } }]),
    u([{ type: 'tool_result', tool_use_id: 't3', content: 'ok' }]),
    a([{ type: 'text', text: 'Some prose without anything useful in it at all.' }]),
    a([{ type: 'text', text: 'Done for now.' }]),
  ];
  const note = buildHandoff(lines.map((l) => JSON.stringify(l)).join('\n'))!;
  assert.match(note, /Decisions and next steps mentioned earlier:\n {2}- We decided to make always the default\.\n {2}- Next: add tests for the note/);
  assert.match(note, /Still failing when the session ended:\n {2}- `npm test`: not ok 3 - handoff default/);
  assert.ok(!note.includes('typecheck'), 'a command that passed later is not reported');
  assert.ok(!note.includes('prose without'), 'only decision and next-step lines are kept');
});

test('audit compounds output cost over the turns that followed', () => {
  const p = parseSession(transcript('a', 5, 100_000))!;
  assert.equal(p.cost.requests, 5);
  assert.equal(p.cost.reread, 500_000);
  assert.equal(p.cost.peak, 100_000);
  const big = p.outputs.find((o) => o.what === 'Bash: cat server.log')!;
  assert.equal(big.tokens, 10_000);
  assert.equal(big.turnsAfter, 4);
  assert.equal(big.compounded, 40_000);

  const t = join(dir, 'audit.jsonl');
  writeFileSync(t, transcript('a', 5, 100_000));
  const db = openDb(':memory:');
  db.prepare(`INSERT INTO saver_events (ts, session_id, kind, saved_chars) VALUES (?, ?, ?, ?)`)
    .run('2026-12-04T10:01:30Z', 'a', 'trimmed_output', 40_000);
  const audit = runAudit(db, { days: 3650, files: [t] });
  assert.deepEqual(audit.saver, [{ kind: 'trimmed_output', count: 1, tokens: 10_000, compounded: 30_000 }]);
  const text = formatAudit(audit, 30, true);
  assert.match(text, /Context re-read +500k/);
  assert.match(text, /large outputs trimmed/);
});

test('config validation', () => {
  const c = setSaverOption(structuredClone(DEFAULT_CONFIG), 'duplicateReads', 'warn');
  assert.equal(c.saver.duplicateReads, 'warn');
  assert.throws(() => setSaverOption(c, 'duplicateReads', 'maybe'), /one of/);
  assert.throws(() => setSaverOption(c, 'capReadLines', '-5'), /non-negative/);
  assert.throws(() => setSaverOption(c, 'nope', '1'), /unknown/);
  assert.equal(setSaverOption(c, 'trimOutputs', 'off').saver.trimOutputs, false);
  assert.ok(!existsSync(join(process.env.WONT_HOME!, 'config.json')), 'validation does not write');
});

test('output Claude Code already saved to a file is not trimmed again, but is still learned from', () => {
  const db = openDb(':memory:');
  const out = postToolHook(db, j({
    session_id: 's', cwd: '/p', tool_use_id: 'persist1', tool_name: 'Bash', tool_input: { command: 'cargo build' },
    tool_response: { stdout: 'x'.repeat(30_000), stderr: '', interrupted: false, isImage: false,
      persistedOutputPath: '/tmp/x.txt', persistedOutputSize: 2_700_000 },
  }), on());
  assert.equal(out, '');
  assert.ok(listRules(db).some((r) => r.text.includes('cargo build')));
});

test('config file stores only overrides, so new defaults reach existing users', async () => {
  const { loadConfig, saveConfig, configPath } = await import('../src/config.ts');
  const cfg = loadConfig();
  saveConfig({ ...cfg, saver: { ...cfg.saver, enabled: true, duplicateReads: 'warn' } });
  assert.deepEqual(JSON.parse(readFileSync(configPath(), 'utf8')), { saver: { enabled: true, duplicateReads: 'warn' } });
  assert.equal(loadConfig().saver.trimOutputChars, DEFAULT_CONFIG.saver.trimOutputChars);
});

test('handoff reads only the start and end of a huge transcript', () => {
  const line = (o: unknown) => JSON.stringify(o) + '\n';
  const t = join(dir, 'huge.jsonl');
  const filler = line({ type: 'assistant', message: { content: [{ type: 'text', text: 'middle '.repeat(200) }] } });
  writeFileSync(
    t,
    line({ type: 'user', message: { content: 'Original goal: ship the rename' } }) +
      filler.repeat(2000) + // ~2.8 MB nobody needs
      line({ type: 'user', message: { content: 'latest: fix the slow startup' } }) +
      line({ type: 'assistant', message: { content: [{ type: 'text', text: 'Next: measure it again.' }] } }),
  );
  const text = readTranscriptEnds(t, 4096, 8192);
  assert.ok(text.length < 4096 + 8192, 'only the two ends are read');
  for (const l of text.split('\n').filter(Boolean)) JSON.parse(l); // no line cut in half
  const note = buildHandoff(text)!;
  assert.match(note, /Original goal: Original goal: ship the rename/);
  assert.match(note, /latest: fix the slow startup/);
  assert.match(note, /Where it left off: Next: measure it again\./);
});

test('status line shows context, a /clear hint past the warning, rules and savings', async () => {
  const { statusLine } = await import('../src/statusline.ts');
  const { rememberRule } = await import('../src/store.ts');
  const db = openDb(':memory:');
  const cfg = on();
  const t = join(dir, 'status.jsonl');
  const plain = (s: string) => s.replace(/\x1b\[\d+m/g, '');

  writeFileSync(t, transcript('st', 3, 40_000));
  assert.equal(plain(statusLine(db, j({ session_id: 'st', transcript_path: t, cwd: '/proj' }), cfg)), 'wont · ctx 40k');

  writeFileSync(t, transcript('st', 3, 312_000));
  rememberRule(db, 'use pnpm for installs');
  db.prepare(`INSERT INTO saver_events (ts, session_id, kind, saved_chars) VALUES (?, ?, ?, ?)`).run('2026-12-05', 'st', 'trimmed_output', 160_000);
  assert.equal(
    plain(statusLine(db, j({ session_id: 'st', transcript_path: t, workspace: { current_dir: '/proj' } }), cfg)),
    'wont · ctx 312k, re-sent every turn · /clear keeps your progress · 1 rule · saved ~40k',
  );
  assert.equal(plain(statusLine(db, 'not json', cfg)), 'wont', 'bad input still renders');
});

test('the agent is asked to offer remembering a lasting preference, once, and never for questions', () => {
  const db = openDb(':memory:');
  const cfg = on();
  const ctxOf = (prompt: string, session = 'p1') => {
    const out = promptHook(db, j({ session_id: session, prompt }), cfg);
    return out ? (parse(out).hookSpecificOutput?.additionalContext as string | undefined) : undefined;
  };

  const first = ctxOf('looks good. but never use emojis in commit messages');
  assert.match(first!, /lasting preference: "Never use emojis in commit messages"/);
  assert.match(first!, /wont remember 'Never use emojis in commit messages'/, 'single quotes: the shell expands nothing');
  assert.equal(ctxOf('never use emojis in commit messages!'), undefined, 'asked once per session');
  assert.equal(ctxOf('why do we never use emojis in commits?'), undefined, 'a question is not a preference');
  assert.equal(ctxOf('add a login page'), undefined);

  assert.ok(ctxOf('always run the tests before committing'));
  assert.equal(ctxOf('from now on keep replies short'), undefined, 'at most two offers per session');
  assert.ok(ctxOf('from now on keep replies short', 'p2'), 'a new session may ask');

  cfg.askToRemember = false;
  assert.equal(ctxOf('never force push to main', 'p3'), undefined, 'switched off');
});

test('a session keeps the project it started in, wherever the shell moves later', async () => {
  const { touchSession } = await import('../src/session.ts');
  const db = openDb(':memory:');
  touchSession(db, { session_id: 'mv', cwd: '/work/app' }, null);
  touchSession(db, { session_id: 'mv', cwd: '/tmp/scratch' }, 1000);
  const row = touchSession(db, { session_id: 'mv', cwd: '/work' }, 2000)!;
  assert.equal(row.project, '/work/app');
  assert.equal(row.context_tokens, 2000);
});
