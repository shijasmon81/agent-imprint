import type { Signal } from './types.ts';

export interface CandidateRule {
  key: string; // normalized form used to merge repeated evidence
  text: string; // imperative instruction shown to the developer and the agent
}

const MAX_RULE_LEN = 160;

export function normalizeKey(s: string): string {
  return s
    .toLowerCase()
    .replace(/[`'"]/g, '')
    .replace(/[^a-z0-9@./_+-]+/g, ' ')
    .trim();
}

function firstSentence(text: string): string {
  return text.split(/\n|(?<=[.!?])\s/)[0]!.trim();
}

function clean(s: string): string {
  return s.replace(/[\s.!,;:]+$/, '').replace(/\s+/g, ' ').trim();
}

function capitalize(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

export function ruleFromCorrection(text: string): CandidateRule | null {
  let s = firstSentence(text);

  // "use X instead of Y" / "use X not Y" / "use X rather than Y"
  const swap = /\buse\s+(.+?)\s+(?:instead of|rather than|not)\s+(.+)$/i.exec(s);
  if (swap) {
    const [a, b] = [clean(swap[1]!), clean(swap[2]!)];
    return { key: normalizeKey(`use ${a} over ${b}`), text: `Use ${a} instead of ${b}` };
  }

  // Strip conversational lead-ins: "no, ...", "actually ...", "wrong. ..."
  for (let prev = ''; prev !== s; ) {
    prev = s;
    s = s.replace(/^(no|nope|actually|wrong|stop|please|but|and|also|so|then|ok|okay|however|well|oh)\b[\s,.:!-]*/i, '');
  }
  s = clean(s.replace(/^don'?t\b/i, 'Do not').replace(/^we\s+(use|prefer)\b/i, '$1'));
  if (s.split(' ').length < 2) return null; // "no." alone carries no rule

  const ruleText = capitalize(s).slice(0, MAX_RULE_LEN);
  return { key: normalizeKey(ruleText), text: ruleText };
}

const STOPWORDS = new Set(
  ('a an the to of and or for in on at it its is be are was this that these those with we i you me my our your ' +
    'can do does dont please just also now then so but not no yes ok okay need want make some all any as by from ' +
    'will would should could have has had get let us here there them they').split(' '),
);

/** Marks a negated instruction in a token set; never a real word. */
const NEGATED = '!not';
const NEGATION = /\b(not|no|never|dont|don'?t|do not|avoid|stop|without)\b/i;
const NEGATION_WORDS = new Set(['not', 'no', 'never', 'dont', 'avoid', 'stop', 'without', 'always']);

/**
 * Content words of a rule or instruction, lightly stemmed, for matching
 * paraphrases. Negation is kept as a marker rather than a word, so
 * "do not add comments" and "never add comments" match each other but not
 * "add comments".
 */
export function contentTokens(text: string): Set<string> {
  const words = normalizeKey(text).split(/[\s/._+-]+/);
  const out = new Set(
    words
      .filter((w) => w.length > 2 && !STOPWORDS.has(w) && !NEGATION_WORDS.has(w))
      .map((w) => w.replace(/ies$/, 'y').replace(/(ing|ed|s)$/, '') || w),
  );
  if (NEGATION.test(text)) out.add(NEGATED);
  return out;
}

/**
 * Whether two instructions say the same thing in different words: the same
 * polarity (both "do" or both "do not"), at least two shared content words,
 * and a Jaccard overlap of 0.6 or more.
 * "Do not add comments to the code" ~ "don't add code comments", but never ~ "add comments".
 */
export function similar(a: Set<string>, b: Set<string>): boolean {
  if (a.has(NEGATED) !== b.has(NEGATED)) return false;
  let shared = 0;
  let size = 0;
  for (const w of a) if (w !== NEGATED) { size++; if (b.has(w)) shared++; }
  for (const w of b) if (w !== NEGATED) size++;
  return shared >= 2 && shared / (size - shared) >= 0.6;
}

/** First two tokens of a shell command, e.g. "npm install" or "git push". */
export function commandPrefix(command: string): string | null {
  const tokens = command.trim().split(/\s+/).filter((t) => !/^[A-Z_]+=/.test(t));
  if (!tokens.length) return null;
  const second = tokens[1] && !tokens[1].startsWith('-') ? ` ${tokens[1]}` : '';
  return `${tokens[0]}${second}`;
}

const RUNNERS = new Set(['npm', 'pnpm', 'yarn', 'bun', 'npx', 'pnpx', 'bunx', 'python', 'python3', 'uv', 'poetry', 'cargo', 'go', 'make', 'docker']);
const SUBCOMMAND_WRAPPERS = new Set(['run', 'exec', 'x', '-m']);

/** Identity of a command for learning its output size: "npm test", "npm run build", "python -m pytest". */
export function noisyKey(command: string): string | null {
  const first = command.split(/&&|\|\||;|\|/)[0]!.trim();
  const tokens = first.split(/\s+/).filter((t) => t && !/^[A-Z_]+=/.test(t));
  if (!tokens.length) return null;
  const out = [tokens[0]!];
  const second = tokens[1];
  if (second && (!second.startsWith('-') || SUBCOMMAND_WRAPPERS.has(second))) {
    out.push(second);
    if (RUNNERS.has(tokens[0]!) && SUBCOMMAND_WRAPPERS.has(second) && tokens[2]) out.push(tokens[2]);
  }
  return out.join(' ');
}

/** True when a command already limits its own output. */
export function isNarrowed(command: string): boolean {
  return /\|\s*(head|tail|grep|rg|wc|less|jq|awk|sed)\b|(?<![\d&])>{1,2}\s*[^&\s]|--silent\b|--quiet\b|\s-q\b|\s-s\b|--reporter[= ]dot\b/.test(command);
}

export function ruleFromSignal(s: Signal): CandidateRule | null {
  switch (s.kind) {
    case 'correction':
    case 'instruction':
      return ruleFromCorrection(s.text);
    case 'rejection': {
      if (!s.text.startsWith('Bash: ')) return null; // file edits are rejected for content, not tool
      const prefix = commandPrefix(s.text.slice('Bash: '.length));
      if (!prefix) return null;
      return { key: normalizeKey(`ask before ${prefix}`), text: `Ask before running \`${prefix}\`` };
    }
    case 'user_modified_edit':
      return null; // v0.2: diff agent proposal vs. final content to learn style rules
    case 'noisy_output': {
      const key = noisyKey(s.text);
      if (!key) return null;
      return {
        key: normalizeKey(`quiet ${key}`),
        text: `Keep \`${key}\` output short (pipe through \`tail -n 80\` or use a quiet flag)`,
      };
    }
  }
}
