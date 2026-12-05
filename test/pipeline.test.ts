import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { parseTranscript } from '../src/adapters/claude-code.ts';
import { openDb } from '../src/db.ts';
import { CONTEXT_HEADER, sessionStartHook, stopHook } from '../src/hook.ts';
import { DEFAULT_CONFIG } from '../src/config.ts';
import { mergeHooks } from '../src/install.ts';
import { collectStats } from '../src/stats.ts';
import { listRules, rulesForProject, scan, setRuleStatus } from '../src/store.ts';

const base = { sessionId: 's1', cwd: '/work/app', timestamp: '2026-12-01T10:00:00Z' };
const line = (o: object) => JSON.stringify({ ...base, ...o });

function transcript(n: number): string {
  return [
    line({ type: 'user', uuid: `u0-${n}`, message: { role: 'user', content: 'add a fetch helper' } }),
    line({
      type: 'assistant', uuid: `a1-${n}`,
      message: { content: [
        { type: 'text', text: 'Adding axios.' },
        { type: 'tool_use', id: `t1-${n}`, name: 'Bash', input: { command: 'npm install axios' } },
      ] },
    }),
    line({
      type: 'user', uuid: `u2-${n}`,
      message: { content: [{ type: 'tool_result', tool_use_id: `t1-${n}`, is_error: true,
        content: "The user doesn't want to proceed with this tool use. The tool use was rejected." }] },
    }),
    line({ type: 'user', uuid: `u3-${n}`, message: { role: 'user', content: 'no, use fetch not axios' } }),
    line({ type: 'user', uuid: `u4-${n}`, isSidechain: true, message: { content: "don't do that" } }),
    line({ type: 'user', uuid: `u5-${n}`, toolUseResult: { filePath: '/work/app/a.ts', userModified: true },
      message: { content: [{ type: 'tool_result', tool_use_id: 'x', content: 'ok' }] } }),
    '{"type":"user", "truncated',
  ].join('\n');
}

test('parses corrections, rejections and user-modified edits', () => {
  const kinds = parseTranscript(transcript(1)).map((s) => `${s.kind}:${s.text}`);
  assert.deepEqual(kinds, [
    'rejection:Bash: npm install axios',
    'correction:no, use fetch not axios',
    'user_modified_edit:/work/app/a.ts',
  ]);
});

test('first prompt of a session is never a correction', () => {
  const t = line({ type: 'user', uuid: 'u', message: { content: "don't use semicolons in this repo" } });
  assert.equal(parseTranscript(t).filter((s) => s.kind === 'correction').length, 0);
});

test('end to end: scan -> approve -> inject -> stats', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ingrain-'));
  const files = [1, 2].map((n) => {
    const f = join(dir, `s${n}.jsonl`);
    writeFileSync(f, transcript(n));
    return f;
  });
  const db = openDb(':memory:');

  const r = scan(db, files);
  assert.equal(r.newSignals, 6);
  assert.equal(r.newRules, 2);
  assert.equal(scan(db, files).files, 0, 'unchanged files are skipped');

  const rules = listRules(db, { status: 'candidate' });
  assert.deepEqual(rules.map((x) => `${x.evidence}x ${x.text}`).sort(), [
    '2x Ask before running `npm install`',
    '2x Use fetch instead of axios',
  ]);

  const cfg = structuredClone(DEFAULT_CONFIG);
  assert.equal(sessionStartHook(db, JSON.stringify({ cwd: '/work/app' }), cfg), '', 'nothing approved yet');

  const fetchRule = rules.find((x) => x.text.includes('fetch'))!;
  setRuleStatus(db, [fetchRule.id], 'approved', '/work/app');
  assert.equal(rulesForProject(db, '/elsewhere').length, 0, 'project scope respected');
  assert.equal(rulesForProject(db, '/work/app/packages/web').length, 1, 'subdirectories inherit');

  const out = JSON.parse(sessionStartHook(db, JSON.stringify({ cwd: '/work/app', session_id: 's9', source: 'startup' }), cfg));
  assert.equal(out.hookSpecificOutput.hookEventName, 'SessionStart');
  assert.equal(out.hookSpecificOutput.additionalContext, `${CONTEXT_HEADER}\n- Use fetch instead of axios`);

  assert.equal(sessionStartHook(db, JSON.stringify({ cwd: '/work/app', source: 'resume' }), cfg), '', 'resume: rules already in history');

  const stats = collectStats(db);
  assert.equal(stats.injections, 1);
  assert.equal(stats.signalsByKind.correction, 2);
  assert.deepEqual(stats.correctionsByWeek.map((w) => w.count), [2]);
});

test('stop hook learns from the live transcript; bad input is harmless', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ingrain-'));
  const f = join(dir, 'live.jsonl');
  writeFileSync(f, transcript(7));
  const db = openDb(':memory:');
  assert.equal(stopHook(db, 'not json'), '');
  stopHook(db, JSON.stringify({ transcript_path: f }));
  assert.equal(listRules(db).length, 2);
});

test('installing hooks keeps user hooks and replaces old ingrain ones', () => {
  const merged = mergeHooks(
    { model: 'x', hooks: { Stop: [
      { hooks: [{ type: 'command', command: 'say done' }] },
      { hooks: [{ type: 'command', command: 'node old/cli.js hook stop' }] },
    ] } },
    { Stop: [{ hooks: [{ type: 'command', command: 'node new/cli.js hook stop' }] }] },
  );
  assert.equal(merged.model, 'x');
  assert.deepEqual(merged.hooks!.Stop!.map((e) => e.hooks[0]!.command), ['say done', 'node new/cli.js hook stop']);
});

test('a plain instruction becomes a rule only when another session repeats it', async () => {
  const { resetLearning } = await import('../src/store.ts');
  const dir = mkdtempSync(join(tmpdir(), 'ingrain-rep-'));
  const session = (id: string, prompts: string[]) => {
    const f = join(dir, `${id}.jsonl`);
    writeFileSync(f, prompts.map((p, i) => JSON.stringify({ ...base, sessionId: id, type: 'user', uuid: `${id}-${i}`, message: { content: p } })).join('\n'));
    return f;
  };
  const db = openDb(':memory:');
  const a = session('a', ['keep the summary short', 'keep the summary short']);
  scan(db, [a]);
  assert.equal(listRules(db).length, 0, 'said twice in one session: not yet a habit');

  const b = session('b', ['keep summaries short']);
  const r = scan(db, [b]);
  assert.equal(r.newRules, 1);
  const [rule] = listRules(db);
  assert.equal(rule!.text, 'Keep summaries short');
  assert.equal(rule!.evidence, 3, 'the earlier mentions count as evidence too');

  const c = session('c', ['Keep the summary short.']);
  scan(db, [c]);
  assert.equal(listRules(db).length, 1, 'a paraphrase joins the same rule');
  assert.equal(listRules(db)[0]!.evidence, 4);

  setRuleStatus(db, [rule!.id], 'approved');
  resetLearning(db);
  assert.equal(listRules(db).length, 1, 'approved rules survive a full rescan');
});

test('remember: a rule told directly is approved at once and sent to new sessions', async () => {
  const { rememberRule } = await import('../src/store.ts');
  const db = openDb(':memory:');
  const r = rememberRule(db, "remember: don't force push.")!;
  assert.equal(r.text, 'Do not force push');
  const [rule] = listRules(db);
  assert.equal(rule!.status, 'approved');
  assert.equal(rule!.kind, 'preference');
  assert.equal(rule!.kindSource, 'user');
  assert.deepEqual(rulesForProject(db, '/any/project').map((x) => x.text), ['Do not force push']);

  const again = rememberRule(db, 'never do a force push')!;
  assert.equal(again.id, r.id, 'the same rule in other words updates it, no duplicate');
  assert.equal(again.replaced, 'Do not force push');
  assert.equal(listRules(db).length, 1);

  const local = rememberRule(db, 'use tabs for indentation', '/work/app')!;
  assert.deepEqual(rulesForProject(db, '/work/app/src').map((x) => x.id).sort(), [r.id, local.id].sort());
  assert.deepEqual(rulesForProject(db, '/elsewhere').map((x) => x.id), [r.id], 'a project rule stays in its project');
  assert.equal(rememberRule(db, 'remember'), null, 'nothing to remember');
});

test('remember never turns a rejected rule into its opposite', async () => {
  const { rememberRule } = await import('../src/store.ts');
  const db = openDb(':memory:');
  const no = rememberRule(db, 'do not add comments to the code')!;
  setRuleStatus(db, [no.id], 'rejected');
  const yes = rememberRule(db, 'add comments to the code')!;
  assert.notEqual(yes.id, no.id);
  assert.equal(yes.replaced, null);
  assert.deepEqual(listRules(db).map((r) => `${r.status} ${r.text}`).sort(), ['approved Add comments to the code', 'rejected Do not add comments to the code']);
});
