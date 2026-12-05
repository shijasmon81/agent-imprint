import { readFileSync, statSync } from 'node:fs';
import { listTranscripts, parseTranscript } from './adapters/claude-code.js';
import { classifyHeuristic } from './classify.js';
import { transaction } from './db.js';
import { contentTokens, normalizeKey, ruleFromSignal, similar } from './learn.js';
/** Signal kinds whose rules are worded by people, so paraphrases should merge. */
const WORDED = new Set(['correction', 'instruction']);
/** A plain instruction must repeat within this many days to become a habit. */
const WAIT_DAYS = 90;
const MAX_WAITING = 2_000;
/**
 * Ingest signals into the store and attach each to a candidate rule.
 *
 * - Exact key: same rule.
 * - Correction or instruction worded differently but meaning the same: joins
 *   that rule as more evidence instead of starting a near-duplicate.
 * - Plain instruction: becomes a rule only when a similar instruction shows up
 *   in a different session; until then it waits, unlinked.
 */
export function ingest(db, signals) {
    const now = new Date().toISOString();
    const insertSignal = db.prepare(`INSERT OR IGNORE INTO signals (source, external_id, kind, session_id, project, ts, text, context)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`);
    const insertRule = db.prepare(`INSERT OR IGNORE INTO rules (key, text, created_at, updated_at) VALUES (?, ?, ?, ?)`);
    const ruleId = db.prepare(`SELECT id FROM rules WHERE key = ?`);
    const linkRule = db.prepare(`UPDATE signals SET rule_id = ? WHERE id = ?`);
    const touchRule = db.prepare(`UPDATE rules SET updated_at = ? WHERE id = ?`);
    // Learned rules and waiting instructions, loaded only when this batch has
    // something worded by a person: the token saver ingests one noisy command at
    // a time, and must not pay for this. Waiting instructions older than
    // WAIT_DAYS are dropped from matching, so the work stays bounded.
    const needsWords = signals.some((s) => WORDED.has(s.kind));
    const worded = needsWords
        ? db.prepare(`SELECT id, text FROM rules WHERE origin = 'learned'`).all().map((r) => ({ id: r.id, tokens: contentTokens(r.text) }))
        : [];
    const since = new Date(Date.now() - WAIT_DAYS * 86_400_000).toISOString();
    const waiting = needsWords
        ? db.prepare(`SELECT id, session_id AS sessionId, text FROM signals
           WHERE kind = 'instruction' AND rule_id IS NULL AND ts >= ? ORDER BY ts DESC LIMIT ${MAX_WAITING}`).all(since).map((w) => ({ ...w, tokens: contentTokens(w.text) }))
        : [];
    let newSignals = 0;
    let newRules = 0;
    const touched = new Set();
    const link = (rule, signal) => {
        linkRule.run(rule, signal);
        touchRule.run(now, rule);
        touched.add(rule);
    };
    const createRule = (key, text) => {
        if (insertRule.run(key, text, now, now).changes > 0)
            newRules++;
        const { id } = ruleId.get(key);
        worded.push({ id, tokens: contentTokens(text) });
        return id;
    };
    transaction(db, () => {
        for (const s of signals) {
            const res = insertSignal.run(s.source, s.externalId, s.kind, s.sessionId, s.project, s.timestamp, s.text, s.context ?? null);
            if (res.changes === 0)
                continue; // already seen
            newSignals++;
            const signalId = Number(res.lastInsertRowid);
            const cand = ruleFromSignal(s);
            if (!cand)
                continue;
            const exact = ruleId.get(cand.key);
            if (exact) {
                link(exact.id, signalId);
                continue;
            }
            if (!WORDED.has(s.kind)) {
                link(createRule(cand.key, cand.text), signalId);
                continue;
            }
            const tokens = contentTokens(cand.text);
            const match = worded.find((r) => similar(r.tokens, tokens));
            if (match) {
                link(match.id, signalId);
                continue;
            }
            if (s.kind === 'correction') {
                link(createRule(cand.key, cand.text), signalId);
                continue;
            }
            // A plain instruction: a rule only if it repeats one from another session.
            const repeats = waiting.filter((w) => w.sessionId !== s.sessionId && similar(w.tokens, tokens));
            if (!repeats.length) {
                waiting.push({ id: signalId, sessionId: s.sessionId, text: cand.text, tokens });
                continue;
            }
            const id = createRule(cand.key, cand.text);
            link(id, signalId);
            for (const w of repeats) {
                link(id, w.id);
                waiting.splice(waiting.indexOf(w), 1);
            }
        }
        // New evidence can change a verdict (repetition is the strongest signal).
        reclassify(db, [...touched]);
    });
    return { newSignals, newRules };
}
const MAX_REMEMBERED = 300;
/** The developer's own words, tidied into an instruction: "remember: don't force push" -> "Do not force push". */
export function rememberedText(raw) {
    const t = raw
        .replace(/\s+/g, ' ')
        .trim()
        .replace(/^(please\s+)?(remember|note)( that)?\b[\s:,-]*/i, '')
        .replace(/^don'?t\b/i, 'Do not')
        .replace(/[\s.!,;:]+$/, '');
    return (t.charAt(0).toUpperCase() + t.slice(1)).slice(0, MAX_REMEMBERED);
}
/**
 * Save a rule the developer stated directly. It is approved at once and marked
 * as a preference decided by the developer, so no classifier overrides it.
 * If an existing rule already says the same thing, that rule takes the new
 * wording and is approved instead of a near-duplicate being added.
 */
export function rememberRule(db, raw, scope = 'global') {
    const text = rememberedText(raw);
    if (text.split(' ').length < 2)
        return null;
    const key = normalizeKey(text);
    const now = new Date().toISOString();
    const tokens = contentTokens(text);
    const existing = db.prepare(`SELECT id, text FROM rules WHERE key = ?`).get(key) ??
        db.prepare(`SELECT id, text FROM rules WHERE origin = 'learned'`).all().find((r) => similar(contentTokens(r.text), tokens));
    let id;
    if (existing) {
        id = existing.id;
        db.prepare(`UPDATE rules SET text = ?, updated_at = ? WHERE id = ?`).run(text, now, id);
    }
    else {
        id = Number(db.prepare(`INSERT INTO rules (key, text, created_at, updated_at) VALUES (?, ?, ?, ?)`).run(key, text, now, now)
            .lastInsertRowid);
    }
    setRuleStatus(db, [id], 'approved', scope);
    setRuleKind(db, id, 'preference', 'user', 'told directly with ingrain remember');
    return { id, text, replaced: existing && existing.text !== text ? existing.text : null };
}
/**
 * Forget what was learned automatically and not yet decided, so the next scan
 * re-reads every transcript with the current detection. Approved and rejected
 * rules, and kinds set by the developer or the LLM, are kept.
 */
export function resetLearning(db) {
    const undecided = `SELECT id FROM rules WHERE status = 'candidate' AND origin = 'learned' AND kind_source = 'heuristic'`;
    let removed = 0;
    transaction(db, () => {
        db.prepare(`DELETE FROM signals WHERE kind IN ('correction', 'instruction') AND (rule_id IS NULL OR rule_id IN (${undecided}))`).run();
        removed = Number(db.prepare(`DELETE FROM rules WHERE id IN (${undecided}) AND id NOT IN (SELECT rule_id FROM signals WHERE rule_id IS NOT NULL)`)
            .run().changes);
        db.prepare(`DELETE FROM scan_state`).run();
    });
    return removed;
}
/**
 * Re-run the heuristic classifier. Only touches rules whose kind was decided
 * by the heuristic, so LLM and developer decisions are never overwritten.
 */
export function reclassify(db, ids) {
    const rows = (ids
        ? ids.map((id) => getRule(db, id)).filter((r) => !!r)
        : listRules(db)).filter((r) => r.kindSource === 'heuristic');
    const update = db.prepare(`UPDATE rules SET kind = ?, kind_reason = ? WHERE id = ? AND kind_source = 'heuristic'`);
    for (const r of rows) {
        const c = classifyHeuristic(r.text, r.evidence);
        update.run(c.kind, `score ${c.score}: ${c.reasons.join('; ') || 'no cues'}`, r.id);
    }
    return rows.length;
}
/** Scan transcripts, skipping files unchanged since the last scan. */
export function scan(db, files = listTranscripts()) {
    const getState = db.prepare(`SELECT size, mtime FROM scan_state WHERE file = ?`);
    const setState = db.prepare(`INSERT INTO scan_state (file, size, mtime) VALUES (?, ?, ?)
     ON CONFLICT(file) DO UPDATE SET size = excluded.size, mtime = excluded.mtime`);
    const total = { files: 0, newSignals: 0, newRules: 0 };
    for (const file of files) {
        let st;
        try {
            st = statSync(file);
        }
        catch {
            continue;
        }
        const prev = getState.get(file);
        if (prev && prev.size === st.size && prev.mtime === st.mtimeMs)
            continue;
        const r = ingest(db, parseTranscript(readFileSync(file, 'utf8')));
        setState.run(file, st.size, st.mtimeMs);
        total.files++;
        total.newSignals += r.newSignals;
        total.newRules += r.newRules;
    }
    return total;
}
const RULE_SELECT = `
  SELECT r.id, r.key, r.text, r.status, r.scope, r.kind, r.kind_source AS kindSource, r.kind_reason AS kindReason, r.origin,
         r.created_at AS createdAt, r.updated_at AS updatedAt, COUNT(s.id) AS evidence
  FROM rules r LEFT JOIN signals s ON s.rule_id = r.id`;
export function listRules(db, filter = {}) {
    const where = [];
    const params = [];
    if (filter.status) {
        where.push('r.status = ?');
        params.push(filter.status);
    }
    if (filter.origin) {
        where.push(filter.origin.endsWith('%') ? 'r.origin LIKE ?' : 'r.origin = ?');
        params.push(filter.origin);
    }
    if (filter.kinds?.length) {
        where.push(`r.kind IN (${filter.kinds.map(() => '?').join(', ')})`);
        params.push(...filter.kinds);
    }
    const sql = `${RULE_SELECT} ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
    GROUP BY r.id ORDER BY evidence DESC, r.updated_at DESC`;
    return db.prepare(sql).all(...params);
}
export function getRule(db, id) {
    return db.prepare(`${RULE_SELECT} WHERE r.id = ? GROUP BY r.id`).get(id);
}
export function setRuleStatus(db, ids, status, scope) {
    const stmt = db.prepare(`UPDATE rules SET status = ?, scope = COALESCE(?, scope), updated_at = ? WHERE id = ?`);
    const now = new Date().toISOString();
    return ids.reduce((n, id) => n + Number(stmt.run(status, scope ?? null, now, id).changes), 0);
}
/** Record a kind decision. A 'user' decision is final; 'llm' never overrides 'user'. */
export function setRuleKind(db, id, kind, source, reason, newText) {
    const guard = source === 'llm' ? `AND kind_source <> 'user'` : '';
    const res = db
        .prepare(`UPDATE rules SET kind = ?, kind_source = ?, kind_reason = ?, text = COALESCE(?, text), updated_at = ?
       WHERE id = ? ${guard}`)
        .run(kind, source, reason, newText ?? null, new Date().toISOString(), id);
    return res.changes > 0;
}
export function editRuleText(db, id, text) {
    const res = db.prepare(`UPDATE rules SET text = ?, updated_at = ? WHERE id = ?`).run(text, new Date().toISOString(), id);
    return res.changes > 0;
}
export function evidenceFor(db, id) {
    return db
        .prepare(`SELECT kind, source, project, ts, text, context FROM signals WHERE rule_id = ? ORDER BY ts DESC`)
        .all(id);
}
/**
 * Approved rules that apply to a working directory. Learned rules come first:
 * what the developer actually does outranks a pack's generic standard.
 */
export function rulesForProject(db, cwd, limit = 25, mode = 'pack+learn') {
    const originFilter = mode === 'pack' ? `AND origin LIKE 'pack:%'` : mode === 'learn' ? `AND origin = 'learned'` : '';
    return db
        .prepare(`SELECT id, text FROM rules
       WHERE status = 'approved' AND (scope = 'global' OR scope = ? OR ? LIKE scope || '/%') ${originFilter}
       ORDER BY CASE WHEN origin = 'learned' THEN 0 ELSE 1 END, id LIMIT ?`)
        .all(cwd, cwd, limit);
}
