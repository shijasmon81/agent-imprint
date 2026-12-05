/**
 * Heuristic detection of what a person tells their agent, in free-text prompts.
 * Deliberately cheap: no LLM call. False positives are fine because every
 * rule needs evidence and human approval before it is ever injected.
 *
 * Two kinds of message matter:
 * - a correction or standing instruction ("no, use fetch", "always run the tests"):
 *   worth a candidate rule on first sight;
 * - a plain instruction ("keep the summary short"): only worth a rule once the
 *   same instruction comes back in another session (store.ts does that match).
 */
const MAX_SENTENCE = 400;
const MAX_PROMPT = 2000; // longer prompts are pasted material, not instructions
/** Openings that on their own say "do it differently from now on". */
const STRONG_LEADING = /^(don'?t|do not|never|always|stop|avoid|please (don'?t|do not|never|always))\b/i;
/** Openings that push back, but often only on the task at hand. */
const WEAK_LEADING = /^(no|nope|actually|wrong|instead|not like that)\b/i;
const ANYWHERE = [
    /\buse\s+\S+\s+(instead of|rather than|not)\s+\S+/i,
    /\b(we|i)\s+(always\s+|never\s+|don'?t\s+)?(use|prefer)\b/i,
    /\bshould(n'?t| not)\b/i,
    /\b(from now on|going forward|in (the )?future|every time|whenever|by default|as a rule)\b/i,
];
/** Words that open a sentence without changing what it asks: "but", "and also", "ok so". */
const LEAD_IN = /^((but|and|also|so|then|ok(ay)?|good|great|thanks|however|oh|hmm|well)\b[\s,.!-]*)+/i;
const NOT_A_CORRECTION = /^(no\s+(worries|problem|thanks|thank you|need)|nope,?\s+that'?s (all|it))\b/i;
/** A question asks; it does not instruct. "no ingrain logos?" is not a correction. */
const QUESTION = /\?\s*$|^(how|why|what|where|when|which|who|whose|can (you|we|i)|could (you|we)|would (you|it)|is (it|there|this|that)|are (there|you|we)|do (you|we)|does (it|this|that)|did (you|it)|will (it|you)|shall we)\b/i;
/** Replies that move the conversation along but carry no instruction. */
const ACK = /^(yes|yeah|yep|ok(ay)?|sure|done|go( ahead)?|continue|proceed|thanks?( you)?|good|great|nice|perfect|cool|fine|hi|hello|try again|do it|ok do it|fix (it|all|them)|looks good|lgtm)\b[\s.!]*$/i;
/** Starts with a one-off action: "add a fetch helper", "commit and push". */
const ACTION = /^(add|put|remove|delete|move|change|fix|update|rename|make|show|create|send|check|run|open|write|build|try|commit|push|pull|merge|deploy|install|publish|test|refactor|implement|give|tell|explain|find|search|read|look)\b/i;
/** Says how work should be done, not just what to do next: "push straight to main", "run the tests before committing". */
const MANNER = /\b(always|never|only|without|instead|directly|straight|short(er)?|brief|concise|simple|plain|before|after|first|by default|keep|style|format|tone|neutral|minimal|consistent(ly)?)\b/i;
/** Remove what the client adds around a prompt: image placeholders and their source paths. */
export function cleanPrompt(text) {
    return text
        .replace(/\[Image(?:: source: [^\]]*| #\d+)\]/gi, ' ')
        .replace(/[ \t]+/g, ' ')
        .trim();
}
/** Sentences and lines of a prompt, each trimmed. */
export function sentences(text) {
    return text
        .split(/\n+|(?<=[.!?])\s+/)
        .map((s) => s.trim())
        .filter(Boolean);
}
/**
 * Text the agent passes through the prompt hook that the person did not type:
 * subagent reports, background-task notices, system wrappers.
 */
const NOT_TYPED = /\[Subagent hand-back\]|<agent-message|<system-reminder|<task-notification|<local-command|<command-(name|message)>/;
function isPrompt(text) {
    return !!text && text.length <= MAX_PROMPT && !text.startsWith('<') && !NOT_TYPED.test(text); // '<': slash commands, system wrappers
}
/** Whether this prompt is something the person typed, short enough to be an instruction. */
export function isTypedPrompt(raw) {
    return isPrompt(cleanPrompt(raw));
}
/** The first sentence that corrects the agent or states a standing instruction, if any. */
export function correctionSentence(raw) {
    const text = cleanPrompt(raw);
    if (!isPrompt(text))
        return null;
    for (const s of sentences(text)) {
        if (s.length > MAX_SENTENCE || QUESTION.test(s) || NOT_A_CORRECTION.test(s))
            continue;
        const core = s.replace(LEAD_IN, ''); // "but never use emojis" is "never use emojis"
        const strong = (t) => STRONG_LEADING.test(t) || ANYWHERE.some((re) => re.test(t));
        if (strong(core))
            return s;
        if (WEAK_LEADING.test(core)) {
            // "no" alone often just steers the conversation ("no, how do I share this?"):
            // what follows must itself be an instruction, not a question or a fragment.
            const rest = core.replace(WEAK_LEADING, '').replace(/^[\s,.:;!-]+/, '');
            if (strong(rest))
                return s;
            if (rest && !QUESTION.test(rest) && rest.split(/\s+/).length >= 3)
                return s;
        }
    }
    return null;
}
export function isCorrection(text) {
    return correctionSentence(text) !== null;
}
/**
 * A short, plain instruction ("keep the summary short", "push straight to main"):
 * not a question, not an acknowledgement, not a bare one-off action, 3 to 15
 * words. Only becomes a rule
 * when it is repeated in another session.
 */
export function instructionSentence(raw) {
    const text = cleanPrompt(raw);
    if (!isPrompt(text))
        return null;
    const parts = sentences(text);
    if (parts.length !== 1)
        return null; // multi-part prompts are task briefs
    const s = parts[0];
    const words = s.split(/\s+/).length;
    if (words < 3 || words > 15 || QUESTION.test(s) || ACK.test(s))
        return null;
    if (ACTION.test(s) && !MANNER.test(s))
        return null; // a task, however often it comes up
    return s;
}
