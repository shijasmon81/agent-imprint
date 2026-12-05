/**
 * Separates durable preferences ("Use fetch instead of axios") from one-off
 * task instructions ("put that also and remove the icon").
 *
 * This is the free, offline first pass. It scores linguistic cues and, most
 * importantly, repetition: a correction made in several sessions is a habit,
 * not a task. Ambiguous rules are marked 'unsure' and can be settled by the
 * optional LLM pass (llm.ts) or by the developer (`ingrain mark`).
 */

import type { RuleKind } from './types.ts';

export type { RuleKind };

export interface Classification {
  kind: RuleKind;
  score: number;
  reasons: string[];
}

interface Cue {
  re: RegExp;
  weight: number;
  reason: string;
  /** Skip this cue when the instruction also applies generally ("Show every ..."). */
  notIfGeneral?: boolean;
}

const GENERAL = /\b(every|each|always|never)\b|\b(for|in|to) (all|any)\b/i;

const PREFERENCE_CUES: Cue[] = [
  {
    re: /\b(always|never|every time|whenever|from now on|by default|going forward|in general|as a rule|in (this|our|the) (repo|project|codebase|team))\b/i,
    weight: 2,
    reason: 'standing language (always/never/by default)',
  },
  { re: /\b(we|i)\s+(always\s+|never\s+)?(use|prefer)\b/i, weight: 2, reason: 'states a habit (we use / I prefer)' },
  { re: /\b(instead of|rather than)\b/i, weight: 1, reason: 'names a substitution' },
  {
    re: /^(use|prefer|avoid|do not|never|always|keep|limit|ask before)\b/i,
    weight: 1,
    reason: 'general imperative',
  },
  {
    re: /\b(style|convention|naming|format(ting)?|indent(ation)?|lint(er|ing)?|tests?|commits?|camel ?case|snake_case|semicolons?|tabs|spaces|types?|typescript|comments?|logger|logging|library|framework|package manager|npm|pnpm|yarn|bun|pip|poetry|uv|imports?|docstrings?|error handling)\b/i,
    weight: 1,
    reason: 'about code style or tooling',
  },
  {
    re: /\b(cite|citations?|sources?|references?|tone|voice|wording|formatting|bullet points?|tables?|headings?|summar(y|ies)|concise|formal|informal|currency|decimals?|rounding|units|calculations?|templates?|style guide|spelling|oxford comma|emails?|reports?|slides?|charts?|invoices?|journal entr(y|ies)|clients?|customers?|students?|candidates?)\b/i,
    weight: 1,
    reason: 'about how work is written, presented or done',
  },
  { re: /\b(every|each)\b|\b(for|in|to) (all|any)\b/i, weight: 1, reason: 'applies generally (every/each/all)' },
];

const TASK_CUES: Cue[] = [
  { re: /\?|^(how|why|what|where|when|which|can you|could you|is it|are there)\b/i, weight: -2, reason: 'is a question' },
  { re: /\b(this|that|these|those|it|here|there)\b/i, weight: -1, reason: 'refers to something in the moment (this/that/it)' },
  { re: /\b(also|(?<!from )now(?! on)|again|first|then|yet|still|just)\b/i, weight: -1, reason: 'sequencing words (also/now/then)' },
  {
    re: /^(put|add|remove|delete|move|change|fix|update|rename|make|show|create|send|confirm|check|run|open|write|build|try)\b/i,
    weight: -1,
    reason: 'starts with a one-off action',
    notIfGeneral: true,
  },
  { re: /\b(need to|want to|let'?s|we only need|can we)\b/i, weight: -1, reason: 'expresses an immediate need' },
  { re: /\b[\w-]+\.(ts|tsx|js|jsx|py|go|rs|java|md|json|ya?ml|html|css)\b|\bline \d+\b/i, weight: -1, reason: 'names a specific file or line' },
];

const LONG_RULE_WORDS = 15;
export const PREFERENCE_THRESHOLD = 2;
export const TASK_THRESHOLD = -1;

export function classifyHeuristic(text: string, evidence = 1): Classification {
  const t = text.trim();
  let score = 0;
  const reasons: string[] = [];
  const general = GENERAL.test(t);
  for (const cue of [...PREFERENCE_CUES, ...TASK_CUES]) {
    if (cue.notIfGeneral && general) continue;
    if (cue.re.test(t)) {
      score += cue.weight;
      reasons.push(`${cue.weight > 0 ? '+' : ''}${cue.weight} ${cue.reason}`);
    }
  }
  if (t.split(/\s+/).length > LONG_RULE_WORDS) {
    score -= 1;
    reasons.push('-1 long and specific');
  }
  if (evidence >= 2) {
    const bonus = Math.min(evidence - 1, 2);
    score += bonus;
    reasons.push(`+${bonus} repeated in ${evidence} places`);
  }
  const kind: RuleKind = score >= PREFERENCE_THRESHOLD ? 'preference' : score <= TASK_THRESHOLD ? 'task' : 'unsure';
  return { kind, score, reasons };
}
