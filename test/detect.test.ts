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

test('a question is never a correction', async () => {
  const { correctionSentence } = await import('../src/detect.ts');
  for (const t of ['no ingrain logos?', 'why did you use axios instead of fetch?', 'should we always run the tests?', 'can you never do that'])
    assert.equal(correctionSentence(t), null, t);
});

test('finds the correction inside a longer message, minus image placeholders', async () => {
  const { correctionSentence } = await import('../src/detect.ts');
  assert.equal(correctionSentence('[Image #3] looks good. but never use emojis in commit messages'), 'but never use emojis in commit messages');
  assert.equal(correctionSentence('From now on keep replies under five lines.'), 'From now on keep replies under five lines.');
  assert.equal(correctionSentence('[Image: source: /tmp/a.png] [Image #2]'), null);
});

test('plain instructions: short, not questions, not thanks, not bare one-off actions', async () => {
  const { instructionSentence } = await import('../src/detect.ts');
  assert.equal(instructionSentence('push straight to main for now'), 'push straight to main for now');
  assert.equal(instructionSentence('keep the summary short'), 'keep the summary short');
  for (const t of ['ok do it', 'yes', 'add a fetch helper', 'commit and push', 'why is it not showing here', 'fix all', 'Build the app. Then deploy it.'])
    assert.equal(instructionSentence(t), null, t);
});

test('paraphrases match, different instructions do not', async () => {
  const { contentTokens, similar } = await import('../src/learn.ts');
  const t = (s: string) => contentTokens(s);
  assert.ok(similar(t('Do not add comments to the code'), t("don't add code comments")));
  assert.ok(similar(t('Keep the summary short'), t('keep summaries short')));
  assert.ok(!similar(t('Keep the summary short'), t('Keep the tests fast')));
});

test('a bare "no" only counts when an instruction follows it', async () => {
  const { correctionSentence } = await import('../src/detect.ts');
  for (const t of ['no how to show this to others', 'no clarity see', 'no.', 'nope'])
    assert.equal(correctionSentence(t), null, t);
  assert.ok(correctionSentence('no, use fetch not axios'));
  assert.ok(correctionSentence('no, the buttons go on the left'));
});

test('rule text drops lead-ins like "but" and "also"', () => {
  assert.equal(ruleFromCorrection('but never use emojis in commit messages')?.text, 'Never use emojis in commit messages');
  assert.equal(ruleFromCorrection('also, always run the tests first')?.text, 'Always run the tests first');
});

test('opposite instructions never match, paraphrases with the same polarity do', async () => {
  const { contentTokens, similar } = await import('../src/learn.ts');
  const t = (s: string) => contentTokens(s);
  assert.ok(!similar(t('Do not add comments to the code'), t('Add comments to the code')));
  assert.ok(!similar(t('never use emojis in commits'), t('use emojis in commits')));
  assert.ok(similar(t('Do not force push to main'), t('never do a force push to main')));
  assert.ok(similar(t('always run the tests'), t('run the tests')));
});
