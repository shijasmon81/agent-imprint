import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isCorrection } from '../src/detect.ts';
import { commandPrefix, ruleFromCorrection } from '../src/learn.ts';

test('detects corrections', () => {
  for (const t of [
    "no, use fetch not axios",
    "don't add comments to every line",
    'we use pnpm here',
    'Always run the tests before committing',
    'you should not touch the generated files',
  ]) assert.ok(isCorrection(t), t);
});

test('ignores ordinary prompts and polite noes', () => {
  for (const t of [
    'add a function to fetch users',
    'no worries, thanks!',
    '<command-name>/clear</command-name>',
    'x'.repeat(500),
  ]) assert.ok(!isCorrection(t), t);
});

test('turns "use X not Y" into a swap rule', () => {
  assert.deepEqual(ruleFromCorrection('no, use fetch not axios'), {
    key: 'use fetch over axios',
    text: 'Use fetch instead of axios',
  });
  assert.equal(ruleFromCorrection('Use `pnpm` instead of `npm`.')?.text, 'Use `pnpm` instead of `npm`');
});

test('strips lead-ins and keeps the instruction', () => {
  assert.equal(ruleFromCorrection("No, don't add comments. Thanks")?.text, 'Do not add comments');
  assert.equal(ruleFromCorrection('we use tabs for indentation')?.text, 'Use tabs for indentation');
  assert.equal(ruleFromCorrection('no.'), null);
});

test('same preference phrased differently merges on key', () => {
  assert.equal(
    ruleFromCorrection("don't add comments")?.key,
    ruleFromCorrection("No, don't add comments!")?.key,
  );
});

test('command prefix', () => {
  assert.equal(commandPrefix('npm install left-pad'), 'npm install');
  assert.equal(commandPrefix('NODE_ENV=prod git push --force'), 'git push');
  assert.equal(commandPrefix('ls -la'), 'ls');
});
