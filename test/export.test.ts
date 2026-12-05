import assert from 'node:assert/strict';
import { test } from 'node:test';
import { agentsBlock, cursorRule, END, removeBlock, START, upsertBlock } from '../src/export.ts';

const content = {
  rules: ['Use pnpm for installs', 'Never use emojis in commit messages'],
  procedures: [{ name: 'release', description: 'How we release. Use when shipping.', body: '1. **Bump.** Edit package.json.', source: 'yours', scope: 'global' }],
};

test('AGENTS.md: a new file gets just the ingrain section', () => {
  const out = upsertBlock(null, agentsBlock(content));
  assert.ok(out.startsWith(START));
  assert.match(out, /## Working preferences\n\n- Use pnpm for installs\n- Never use emojis in commit messages/);
  assert.match(out, /## Procedure: release\n\nHow we release\. Use when shipping\.\n\n1\. \*\*Bump\.\*\*/);
  assert.ok(out.trimEnd().endsWith(END));
});

test("AGENTS.md: the team's own text is never touched, and re-export replaces only our section", () => {
  const team = '# Team guide\n\nRun `make check` before pushing.\n';
  const once = upsertBlock(team, agentsBlock(content));
  assert.ok(once.startsWith(team.trimEnd()));
  const twice = upsertBlock(once + '\n## Notes\nKeep this.\n', agentsBlock({ rules: ['Use pnpm for installs'], procedures: [] }));
  assert.equal(twice.split(START).length, 2, 'exactly one ingrain section');
  assert.doesNotMatch(twice, /emojis/, 'old export replaced');
  assert.match(twice, /Run `make check` before pushing\./);
  assert.match(twice, /## Notes\nKeep this\./, 'text after our section kept');
  const removed = removeBlock(twice);
  assert.doesNotMatch(removed, /ingrain/);
  assert.match(removed, /# Team guide/);
  assert.match(removed, /Keep this\./);
});

test('Cursor rule applies to every request', () => {
  const r = cursorRule(content);
  assert.match(r, /^---\ndescription: .+\nalwaysApply: true\n---\n/);
  assert.match(r, /- Use pnpm for installs/);
});
