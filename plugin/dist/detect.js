/**
 * Heuristic detection of developer corrections in free-text prompts.
 * Deliberately cheap: no LLM call. False positives are fine because every
 * rule needs evidence and human approval before it is ever injected.
 */
const MAX_LEN = 400;
const LEADING = /^(no|nope|don'?t|do not|never|always|stop|instead|actually|wrong|not like that|please (don'?t|do not|never|always)|avoid)\b/i;
const ANYWHERE = [
    /\buse\s+\S+\s+(instead of|rather than|not)\s+\S+/i,
    /\b(we|i)\s+(always\s+|never\s+|don'?t\s+)?(use|prefer)\b/i,
    /\bshould(n'?t| not)\b/i,
];
const NOT_A_CORRECTION = /^(no\s+(worries|problem|thanks|thank you|need)|nope,?\s+that'?s (all|it))\b/i;
export function isCorrection(text) {
    const t = text.trim();
    if (!t || t.length > MAX_LEN)
        return false;
    if (t.startsWith('<'))
        return false; // slash commands, system wrappers, pasted blocks
    if (NOT_A_CORRECTION.test(t))
        return false;
    return LEADING.test(t) || ANYWHERE.some((re) => re.test(t));
}
