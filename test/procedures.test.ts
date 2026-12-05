import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

// No INGRAIN_PACKS_DIR: running from source must find the built catalog by itself.
delete process.env.INGRAIN_PACKS_DIR;
process.env.INGRAIN_HOME = mkdtempSync(join(tmpdir(), 'ingrain-proc-'));

const { openDb } = await import('../src/db.ts');
const { DEFAULT_CONFIG } = await import('../src/config.ts');
const { promptHook, sessionStartHook } = await import('../src/hook.ts');
const { addProcedure, availableProcedures, findProcedure, removeProcedure, suggestRole } = await import('../src/procedures.ts');

const j = (o: object) => JSON.stringify(o);
const cfg = () => structuredClone(DEFAULT_CONFIG);

test('pack procedures ship in the catalog with their steps', () => {
  const p = findProcedure(openDb(':memory:'), '/x', 'bug-fix-workflow')!;
  assert.equal(p.source, 'software-engineer');
  assert.match(p.description, /Use when/);
  assert.match(p.body, /\*\*Reproduce\.\*\*/);
});

test('your procedures: per project or global, yours win over a role\'s, removable', () => {
  const db = openDb(':memory:');
  addProcedure(db, 'release', 'How we release. Use when shipping a version.', '1. **Bump.** Edit package.json.');
  addProcedure(db, 'release', 'App release. Use when shipping the app.', '1. **Tag.** git tag.', '/work/app');
  addProcedure(db, 'code-review', 'Our review. Use when reviewing a PR.', '1. **Run it.** Locally first.');

  assert.equal(findProcedure(db, '/work/app/src', 'release')!.description, 'App release. Use when shipping the app.', 'project beats global');
  assert.equal(findProcedure(db, '/elsewhere', 'release')!.description, 'How we release. Use when shipping a version.');
  assert.equal(findProcedure(db, '/elsewhere', 'code-review')!.source, 'yours', 'yours beat the role\'s of the same name');

  const here = availableProcedures(db, '/elsewhere', ['software-engineer']).map((p) => `${p.name}:${p.source}`);
  assert.deepEqual(here, ['code-review:yours', 'release:yours', 'bug-fix-workflow:software-engineer', 'pull-request-description:software-engineer']);
  assert.equal(availableProcedures(db, '/elsewhere', []).length, 2, 'no active role: only yours');

  assert.throws(() => addProcedure(db, 'Bad Name', 'x', 'y'), /lowercase/);
  assert.throws(() => addProcedure(db, 'empty', 'x', '  '), /no steps/);
  assert.equal(removeProcedure(db, 'release', undefined, '/work/app'), 1, 'only the one that applies here');
  assert.equal(findProcedure(db, '/elsewhere', 'release')!.description, 'How we release. Use when shipping a version.', 'the global one survives');
  assert.equal(removeProcedure(db, 'release', 'global'), 1);
});

test('new sessions are told which procedures exist, not their full text', () => {
  const db = openDb(':memory:');
  addProcedure(db, 'release', 'How we release. Use when shipping a version.', '1. **Bump.** A very specific step.');
  const ctx = JSON.parse(sessionStartHook(db, j({ session_id: 's', cwd: '/p', source: 'startup' }), cfg())).hookSpecificOutput.additionalContext;
  assert.match(ctx, /ingrain procedure show <name>/);
  assert.match(ctx, /- release \(yours\): How we release/);
  assert.doesNotMatch(ctx, /very specific step/, 'steps are read only when needed');
});

test('role suggestion: only for clear matches, once per session, never with a role active', () => {
  assert.equal(suggestRole('fix this failing test, the login throws an error')?.id, 'software-engineer');
  assert.equal(suggestRole('reconcile the bank statement and post the journal entries')?.id, 'accountant');
  for (const t of ['push straight to main', 'make the button blue', 'thanks, looks good']) assert.equal(suggestRole(t), null, t);

  const db = openDb(':memory:');
  const c = cfg();
  const ctx = (prompt: string, session = 'r1') => {
    const out = promptHook(db, j({ session_id: session, prompt }), c);
    return out ? (JSON.parse(out).hookSpecificOutput?.additionalContext as string | undefined) : undefined;
  };
  const first = ctx('fix this failing test, the login throws an error')!;
  assert.match(first, /Software Engineer work/);
  assert.match(first, /ingrain profile add software-engineer/);
  assert.match(first, /bug-fix-workflow/);
  assert.equal(ctx('another failing test throws an error in checkout'), undefined, 'once per session');
  const report = '[Subagent hand-back] The text below is the final report. Hooks must be reviewed before running. Handoff of the design, usability of the page, prototype screens.';
  assert.equal(ctx(report, 'r9'), undefined, 'an agent report passed through the prompt hook is not the user typing');
  c.profile.packs = ['accountant'];
  assert.equal(ctx('fix this failing test, it throws an error', 'r2'), undefined, 'a role is active: they already chose');
});
