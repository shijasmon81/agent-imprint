import assert from 'node:assert/strict';
import { test } from 'node:test';
import { classifyHeuristic } from '../src/classify.ts';
import { openDb } from '../src/db.ts';
import type { LlmItem, ParseClient } from '../src/llm.ts';
import { llmItems, llmReview } from '../src/review.ts';
import { getRule, ingest, listRules, setRuleKind } from '../src/store.ts';
import type { Signal } from '../src/types.ts';

test('durable preferences', () => {
  for (const t of [
    'Use fetch instead of axios',
    'Do not add comments',
    'Use tabs for indentation',
    'Always run the tests before committing',
    'Never use any in TypeScript',
  ]) assert.equal(classifyHeuristic(t).kind, 'preference', t);
});

test('durable preferences outside coding', () => {
  for (const t of [
    'Always cite the source for every figure',
    'Use British spelling in client emails',
    'Do not use bullet points in reports to clients',
    'Show every calculation with its inputs',
    'Keep a formal tone with candidates',
    'Round only the final amounts, never intermediate figures',
  ]) assert.equal(classifyHeuristic(t).kind, 'preference', t);
});

test('one-off task instructions', () => {
  for (const t of [
    'How do I share this with the team',
    'Move that also and drop the banner and the footer text on the page since we are not using it now',
    'We only need to check with them whether the release can wait',
    'Fix the bug in auth.ts line 42',
  ]) assert.equal(classifyHeuristic(t).kind, 'task', t);
});

test('repetition turns an ambiguous rule into a preference', () => {
  const rule = 'Ask before running `git push`';
  assert.equal(classifyHeuristic(rule, 1).kind, 'unsure');
  assert.equal(classifyHeuristic(rule, 2).kind, 'preference');
});

test('reasons explain the score', () => {
  const c = classifyHeuristic('Use fetch instead of axios');
  assert.ok(c.reasons.some((r) => r.includes('substitution')));
});

const sig = (id: string, text: string): Signal => ({
  source: 'test', externalId: id, kind: 'correction', sessionId: 's', project: '/p',
  timestamp: '2026-12-01T00:00:00Z', text, context: 'I added axios',
});

test('ingest classifies new rules and hides tasks from the default view', () => {
  const db = openDb(':memory:');
  ingest(db, [sig('1', 'no, use fetch not axios'), sig('2', 'no, put that also and remove the icon')]);
  const kinds = Object.fromEntries(listRules(db).map((r) => [r.text, r.kind]));
  assert.equal(kinds['Use fetch instead of axios'], 'preference');
  assert.equal(kinds['Put that also and remove the icon'], 'task');
  assert.equal(listRules(db, { status: 'candidate', kinds: ['preference', 'unsure'] }).length, 1);
});

function fakeClient(respond: (items: LlmItem[]) => unknown, calls: LlmItem[][] = []): ParseClient {
  return {
    beta: {
      messages: {
        parse: (async (params: any) => {
          const items = JSON.parse(params.messages[0].content) as LlmItem[];
          calls.push(items);
          return { stop_reason: 'end_turn', parsed_output: respond(items) };
        }) as any,
      },
    },
  };
}

test('LLM review rewrites preferences, flags tasks, never overrides the developer', async () => {
  const db = openDb(':memory:');
  ingest(db, [
    sig('1', "don't do the thing with the logger like that"),
    sig('2', 'no, put that also and remove the icon'),
    sig('3', 'we use pnpm'),
  ]);
  const [logger, icon, pnpm] = ['logger', 'icon', 'pnpm'].map(
    (w) => listRules(db).find((r) => r.text.toLowerCase().includes(w))!,
  );
  setRuleKind(db, pnpm!.id, 'preference', 'user', 'marked by you');

  const calls: LlmItem[][] = [];
  const client = fakeClient(
    (items) => ({
      results: items.map((i) =>
        i.id === logger!.id
          ? { id: i.id, kind: 'preference', rule: 'Use the shared logger, not console.log', reason: 'style' }
          : { id: i.id, kind: 'task', rule: null, reason: 'one-off' },
      ).concat([{ id: 9999, kind: 'preference', rule: 'injected', reason: 'not asked' }]),
    }),
    calls,
  );

  const r = await llmReview(db, { client });
  assert.deepEqual(calls[0]!.map((i) => i.id).sort(), [logger!.id, icon!.id].sort(), 'user-marked rules are not sent');
  assert.ok(calls[0]![0]!.evidence[0]!.includes('developer replied'), 'evidence snippet included');
  assert.deepEqual(r, { sent: 2, preferences: 1, tasks: 1 });

  assert.equal(getRule(db, logger!.id)!.text, 'Use the shared logger, not console.log');
  assert.equal(getRule(db, logger!.id)!.kindSource, 'llm');
  assert.equal(getRule(db, icon!.id)!.kind, 'task');
  assert.equal(getRule(db, pnpm!.id)!.kindSource, 'user');
  assert.equal(listRules(db).some((x) => x.text === 'injected'), false, 'unknown ids ignored');

  assert.equal(llmItems(db).length, 0, 'already-reviewed rules are skipped');
  assert.equal(llmItems(db, { all: true }).length, 2, '--all re-reviews non-user decisions');
});

test('LLM refusal surfaces as an error', async () => {
  const db = openDb(':memory:');
  ingest(db, [sig('1', 'no, use fetch not axios')]);
  const client: ParseClient = {
    beta: { messages: { parse: (async () => ({ stop_reason: 'refusal', parsed_output: null })) as any } },
  };
  await assert.rejects(llmReview(db, { client }), /declined/);
});
