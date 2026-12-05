import { classifyHeuristic } from './classify.ts';
import type { Db } from './db.ts';
import { correctionSentence, isTypedPrompt } from './detect.ts';
import { contentTokens, ruleFromCorrection, similar } from './learn.ts';
import { suggestRole } from './procedures.ts';

/** Single-quote for a POSIX shell: nothing inside is expanded ($HOME, `cmd`, $(cmd)). */
export function shellQuote(s: string): string {
  return `'${s.replace(/'/g, `'\\''`)}'`;
}

/** At most this many offers per session, so the agent never nags. */
const MAX_OFFERS = 2;

/**
 * When the person's message states what reads as a lasting preference
 * ("never use emojis in commit messages"), return an instruction for the agent
 * to ask once, after doing the work, whether ingrain should remember it.
 * Nothing is saved unless the person says yes. Returns null when the message
 * holds no clear preference, the rule is already decided, or this session
 * has been asked enough.
 */
export function rememberOffer(db: Db, prompt: string, sessionId: string | undefined): string | null {
  const sentence = correctionSentence(prompt);
  if (!sentence) return null;
  const cand = ruleFromCorrection(sentence);
  if (!cand || classifyHeuristic(cand.text).kind !== 'preference') return null;

  const tokens = contentTokens(cand.text);
  const same = (text: string) => similar(contentTokens(text), tokens);
  const decided = db.prepare(`SELECT key, text FROM rules WHERE status IN ('approved', 'rejected')`).all() as {
    key: string;
    text: string;
  }[];
  if (decided.some((r) => r.key === cand.key || same(r.text))) return null;

  const asked = db.prepare(`SELECT text FROM remember_offers WHERE session_id = ? AND text NOT LIKE 'role:%'`).all(sessionId ?? '') as {
    text: string;
  }[];
  if (asked.length >= MAX_OFFERS || asked.some((a) => a.text === cand.text || same(a.text))) return null;
  db.prepare(`INSERT INTO remember_offers (ts, session_id, text) VALUES (?, ?, ?)`).run(
    new Date().toISOString(), sessionId ?? '', cand.text,
  );

  return (
    `ingrain: the user's message may state a lasting preference: "${cand.text}". ` +
    'First do what they asked. Then end your reply with one short line asking whether ingrain should remember it for future sessions. ' +
    `If they agree, run \`ingrain remember ${shellQuote(cand.text)}\` (adjust the wording if they ask). ` +
    'If they decline or do not answer, drop it and do not ask again.'
  );
}

/**
 * When a message clearly describes one role's work and that role is not
 * active, have the agent mention it once per session. Never when any role is
 * active: the person has already chosen.
 */
export function roleOffer(db: Db, prompt: string, sessionId: string | undefined, activePacks: string[]): string | null {
  if (activePacks.length || !isTypedPrompt(prompt)) return null; // never react to agent reports or system text
  const pack = suggestRole(prompt);
  if (!pack) return null;
  const key = 'role:';
  const asked = db
    .prepare(`SELECT 1 FROM remember_offers WHERE session_id = ? AND text LIKE ? LIMIT 1`)
    .get(sessionId ?? '', `${key}%`);
  if (asked) return null;
  db.prepare(`INSERT INTO remember_offers (ts, session_id, text) VALUES (?, ?, ?)`).run(
    new Date().toISOString(), sessionId ?? '', `${key}${pack.id}`,
  );
  const procs = (pack.procedures ?? []).map((p) => p.name).join(', ');
  return (
    `ingrain: this looks like ${pack.name} work. ingrain has a ${pack.name} role with working standards` +
    (procs ? ` and step-by-step procedures (${procs})` : '') +
    '. After handling the request, mention this once in one short line: they can turn it on for every session with ' +
    `\`ingrain profile add ${pack.id}\`, or for this chat with /ingrain-roles:role ${pack.id}. Do not mention it again.`
  );
}
