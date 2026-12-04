import type { Db } from './db.ts';

export interface Stats {
  signalsByKind: Record<string, number>;
  correctionsByWeek: { week: string; count: number }[];
  rulesByStatus: Record<string, number>;
  rulesByKind: Record<string, number>;
  injections: number;
  avgInjectedTokens: number;
}

const CHARS_PER_TOKEN = 4; // rough estimate; v0.2 should use real token counts from transcripts

export function collectStats(db: Db, weeks = 8): Stats {
  const toRecord = (rows: unknown[]) =>
    Object.fromEntries((rows as { k: string; n: number }[]).map((r) => [r.k, r.n]));

  const signalsByKind = toRecord(db.prepare(`SELECT kind AS k, COUNT(*) AS n FROM signals GROUP BY kind`).all());
  const rulesByStatus = toRecord(db.prepare(`SELECT status AS k, COUNT(*) AS n FROM rules GROUP BY status`).all());
  const rulesByKind = toRecord(db.prepare(`SELECT kind AS k, COUNT(*) AS n FROM rules GROUP BY kind`).all());
  const correctionsByWeek = db
    .prepare(
      `SELECT strftime('%Y-W%W', ts) AS week, COUNT(*) AS count FROM signals
       WHERE kind = 'correction' AND ts <> '' GROUP BY week ORDER BY week DESC LIMIT ?`,
    )
    .all(weeks)
    .reverse() as { week: string; count: number }[];
  const inj = db.prepare(`SELECT COUNT(*) AS n, COALESCE(AVG(chars), 0) AS avg FROM injections`).get() as {
    n: number;
    avg: number;
  };

  return {
    signalsByKind,
    correctionsByWeek,
    rulesByStatus,
    rulesByKind,
    injections: inj.n,
    avgInjectedTokens: Math.round(inj.avg / CHARS_PER_TOKEN),
  };
}
