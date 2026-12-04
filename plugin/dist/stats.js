const CHARS_PER_TOKEN = 4; // rough estimate; v0.2 should use real token counts from transcripts
export function collectStats(db, weeks = 8) {
    const toRecord = (rows) => Object.fromEntries(rows.map((r) => [r.k, r.n]));
    const signalsByKind = toRecord(db.prepare(`SELECT kind AS k, COUNT(*) AS n FROM signals GROUP BY kind`).all());
    const rulesByStatus = toRecord(db.prepare(`SELECT status AS k, COUNT(*) AS n FROM rules GROUP BY status`).all());
    const rulesByKind = toRecord(db.prepare(`SELECT kind AS k, COUNT(*) AS n FROM rules GROUP BY kind`).all());
    const correctionsByWeek = db
        .prepare(`SELECT strftime('%Y-W%W', ts) AS week, COUNT(*) AS count FROM signals
       WHERE kind = 'correction' AND ts <> '' GROUP BY week ORDER BY week DESC LIMIT ?`)
        .all(weeks)
        .reverse();
    const inj = db.prepare(`SELECT COUNT(*) AS n, COALESCE(AVG(chars), 0) AS avg FROM injections`).get();
    return {
        signalsByKind,
        correctionsByWeek,
        rulesByStatus,
        rulesByKind,
        injections: inj.n,
        avgInjectedTokens: Math.round(inj.avg / CHARS_PER_TOKEN),
    };
}
