import Anthropic from '@anthropic-ai/sdk';
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';
import { z } from 'zod';

/**
 * Optional LLM pass: asks Claude whether each candidate rule is a durable
 * preference or a one-off task, and rewrites preferences as clean, general
 * instructions. Opt-in only (`ingrain classify --llm`): it sends the rule text
 * and short evidence snippets to the Claude API.
 */

export const DEFAULT_MODEL = 'claude-opus-5-5';
const BATCH_SIZE = 40;

export interface LlmItem {
  id: number;
  rule: string;
  evidence: string[];
}

const Verdict = z.object({
  id: z.number().int(),
  kind: z.enum(['preference', 'task']),
  rule: z.string().nullable(),
  reason: z.string(),
});
const Verdicts = z.object({ results: z.array(Verdict) });
export type LlmVerdict = z.infer<typeof Verdict>;

const SYSTEM = `You review candidate rules that a tool extracted from a developer's conversations with AI coding agents.

For each item, decide whether it is:
- "preference": a durable standard the developer would want applied in future, unrelated sessions, such as coding style, preferred libraries or tools, workflow habits, or project conventions.
- "task": a one-off instruction that only made sense in that moment, such as a specific change to the current output, a question, or feedback on one result.

When unsure, choose "task". Saving a one-off instruction as a rule pollutes every future session, while missing a real preference costs only one more correction.

For a preference, set "rule" to a short, general imperative (under 20 words) that makes sense without the original conversation. Keep library, tool and project names that matter. For a task, set "rule" to null.

Give a one-sentence "reason" for each decision. Return one result for every input id.`;

/** The minimal surface we need from the SDK client, so tests can inject a fake. */
export interface ParseClient {
  beta: { messages: { parse: Anthropic['beta']['messages']['parse'] } };
}

export async function classifyWithLlm(
  items: LlmItem[],
  opts: { model?: string; client?: ParseClient } = {},
): Promise<LlmVerdict[]> {
  const client = opts.client ?? new Anthropic();
  const model = opts.model ?? DEFAULT_MODEL;
  const out: LlmVerdict[] = [];

  for (let i = 0; i < items.length; i += BATCH_SIZE) {
    const batch = items.slice(i, i + BATCH_SIZE);
    const response = await client.beta.messages.parse({
      model,
      max_tokens: 16000,
      // Server-side fallback: if a safety classifier declines, the API retries on a recommended model.
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      output_config: { effort: 'low', format: betaZodOutputFormat(Verdicts) },
      system: SYSTEM,
      messages: [{ role: 'user', content: JSON.stringify(batch, null, 1) }],
    });
    if (response.stop_reason === 'refusal') throw new Error('the model declined to classify this batch');
    if (response.stop_reason === 'max_tokens') throw new Error('response was cut off; try fewer rules at once');
    const parsed = response.parsed_output;
    if (!parsed) throw new Error('could not parse the model response');

    const ids = new Set(batch.map((b) => b.id));
    out.push(...parsed.results.filter((r) => ids.has(r.id))); // ignore ids we didn't ask about
  }
  return out;
}
