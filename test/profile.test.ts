import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { DEFAULT_CONFIG } from '../src/config.ts';
import { openDb } from '../src/db.ts';
import { sessionStartHook } from '../src/hook.ts';
import { addPack, listPacks, syncPacks, validatePack } from '../src/profile.ts';
import { ingest, listRules, rulesForProject, setRuleStatus } from '../src/store.ts';

const REAL_PACKS = join(import.meta.dirname, '..', 'packs');

test('every shipped pack is valid and small enough to be cheap', () => {
  const packs = listPacks(REAL_PACKS);
  assert.ok(packs.length >= 19);
  for (const p of packs) assert.ok((p.skills ?? []).length >= 2, `${p.id} needs at least 2 procedures`);
  for (const p of packs) assert.ok(p.rules.length <= 15, p.id);
  assert.ok(packs.some((p) => p.category === 'Finance'), 'not only developer roles');
});

test('pack validation rejects oversized or malformed packs', () => {
  const base = { id: 'x', name: 'X', category: 'C', description: 'd', rules: ['ok'] };
  assert.ok(validatePack(base, 't'));
  assert.throws(() => validatePack({ ...base, id: 'Bad Id' }, 't'), /lowercase/);
  assert.throws(() => validatePack({ ...base, rules: Array(16).fill('r') }, 't'), /at most 15/);
  assert.throws(() => validatePack({ ...base, rules: ['x'.repeat(200)] }, 't'), /skill/);
});

function packDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'imprint-packs-'));
  const write = (id: string, rules: string[]) => {
    mkdirSync(join(dir, id));
    writeFileSync(join(dir, id, 'pack.json'), JSON.stringify({ id, name: id, category: 'Test', description: 'd', rules }));
  };
  write('dev', ['Use type hints', 'Write tests']);
  write('acct', ['Show every calculation']);
  return dir;
}

test('set, switch and remove packs; rejected pack rules stay rejected', () => {
  const db = openDb(':memory:');
  const dir = packDir();
  assert.deepEqual(syncPacks(db, ['dev'], dir), { added: 2, removed: 0, unknown: [] });
  const hints = listRules(db, { origin: 'pack:dev' }).find((r) => r.text === 'Use type hints')!;
  assert.equal(hints.status, 'approved');
  assert.equal(hints.kindSource, 'pack');

  setRuleStatus(db, [hints.id], 'rejected');
  assert.deepEqual(syncPacks(db, ['acct'], dir), { added: 1, removed: 1, unknown: [] }, 'switch: rejected rule kept as memory');
  assert.equal(syncPacks(db, ['acct', 'dev'], dir).added, 1, 're-adding dev does not revive the rejected rule');
  assert.equal(listRules(db, { origin: 'pack:dev' }).find((r) => r.text === 'Use type hints')!.status, 'rejected');
  assert.deepEqual(syncPacks(db, ['nope'], dir).unknown, ['nope']);
});

test('mode decides which rules reach the agent; learned rules come first', () => {
  const db = openDb(':memory:');
  const dir = packDir();
  addPack(db, listPacks(dir).find((p) => p.id === 'dev')!);
  ingest(db, [{ source: 't', externalId: '1', kind: 'correction', sessionId: 's', project: '/p', timestamp: '', text: 'no, use pnpm not npm' }]);
  const learned = listRules(db, { origin: 'learned' })[0]!;
  setRuleStatus(db, [learned.id], 'approved');

  const texts = (mode: 'pack' | 'pack+learn' | 'learn') => rulesForProject(db, '/p', 25, mode).map((r) => r.text);
  assert.deepEqual(texts('pack+learn'), ['Use pnpm instead of npm', 'Use type hints', 'Write tests']);
  assert.deepEqual(texts('pack'), ['Use type hints', 'Write tests']);
  assert.deepEqual(texts('learn'), ['Use pnpm instead of npm']);

  const cfg = { ...structuredClone(DEFAULT_CONFIG), profile: { packs: ['dev'], mode: 'learn' as const } };
  const ctx = JSON.parse(sessionStartHook(db, JSON.stringify({ cwd: '/p', source: 'startup' }), cfg)).hookSpecificOutput.additionalContext;
  assert.ok(ctx.includes('pnpm') && !ctx.includes('type hints'), 'session start respects the mode');
});
