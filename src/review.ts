import type { Db } from './db.ts';
import { classifyWithLlm, type LlmItem, type ParseClient } from './llm.ts';
import { evidenceFor, listRules, setRuleKind } from './store.ts';

const EVIDENCE_PER_RULE = 2;
const SNIPPET = 200;

/** Candidate rules the LLM should look at, with a little evidence each. */
export function llmItems(db: Db, opts: { all?: boolean } = {}): LlmItem[] {
  return listRules(db, { status: 'candidate' })
    .filter((r) => r.kindSource !== 'user' && (opts.all || r.kindSource === 'heuristic'))
    .map((r) => ({
      id: r.id,
      rule: r.text,
      evidence: evidenceFor(db, r.id)
        .slice(0, EVIDENCE_PER_RULE)
        .map((e) =>
          e.kind === 'correction' && e.context
            ? `agent said: "${e.context.slice(0, SNIPPET)}" / developer replied: "${e.text.slice(0, SNIPPET)}"`
            : `${e.kind}: ${e.text.slice(0, SNIPPET)}`,
        ),
    }));
}

export interface LlmReviewResult {
  sent: number;
  preferences: number;
  tasks: number;
}

export async function llmReview(
  db: Db,
  opts: { all?: boolean; model?: string; client?: ParseClient } = {},
): Promise<LlmReviewResult> {
  const items = llmItems(db, opts);
  const result: LlmReviewResult = { sent: items.length, preferences: 0, tasks: 0 };
  if (!items.length) return result;
  for (const v of await classifyWithLlm(items, opts)) {
    const text = v.kind === 'preference' ? v.rule?.trim() || null : null;
    if (setRuleKind(db, v.id, v.kind, 'llm', v.reason, text)) {
      if (v.kind === 'preference') result.preferences++;
      else result.tasks++;
    }
  }
  return result;
}
