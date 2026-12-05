import { classifyHeuristic } from './classify.ts';
import type { Db } from './db.ts';
import { correctionSentence } from './detect.ts';
import { contentTokens, ruleFromCorrection, similar } from './learn.ts';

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

  const asked = db.prepare(`SELECT text FROM remember_offers WHERE session_id = ?`).all(sessionId ?? '') as {
    text: string;
  }[];
  if (asked.length >= MAX_OFFERS || asked.some((a) => a.text === cand.text || same(a.text))) return null;
  db.prepare(`INSERT INTO remember_offers (ts, session_id, text) VALUES (?, ?, ?)`).run(
    new Date().toISOString(), sessionId ?? '', cand.text,
  );

  const quoted = cand.text.replace(/"/g, '\\"');
  return (
    `ingrain: the user's message may state a lasting preference: "${cand.text}". ` +
    'First do what they asked. Then end your reply with one short line asking whether ingrain should remember it for future sessions. ' +
    `If they agree, run \`ingrain remember "${quoted}"\` (adjust the wording if they ask). ` +
    'If they decline or do not answer, drop it and do not ask again.'
  );
}
