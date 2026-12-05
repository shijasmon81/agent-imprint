import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { transaction, type Db } from './db.ts';
import { normalizeKey } from './learn.ts';

/**
 * Role packs: a ready-made starting point for a job (software engineer,
 * accountant, ...). A pack's short standards become rules in ingrain, and
 * its procedures ship as skills. Pack rules are defaults, not law: the
 * developer can reject any of them, and learned rules outrank them.
 */

export interface Pack {
  id: string;
  name: string;
  category: string;
  description: string;
  rules: string[];
  skills?: string[];
  /** Filled in by the build from skills/<name>/SKILL.md, so the CLI can show and suggest them. */
  procedures?: PackProcedure[];
}

export interface PackProcedure {
  name: string;
  /** What it is and when to use it ("... Use when asked to fix a bug, error or failing test."). */
  description: string;
  body: string;
}

export const MAX_PACK_RULES = 15;
export const MAX_RULE_CHARS = 140;

/** Built plugin: plugin/packs/<id>.json. Source checkout: packs/<id>/pack.json. */
export function packsDir(): string {
  if (process.env.INGRAIN_PACKS_DIR) return process.env.INGRAIN_PACKS_DIR;
  const here = dirname(fileURLToPath(import.meta.url));
  // Running from source (src/): the built catalog in plugin/packs carries each
  // pack's procedures; the source packs/ do not, which would silently turn off
  // procedures and role suggestions. Fall back to packs/ before the first build.
  const built = join(here, '..', 'plugin', 'packs');
  return existsSync(built) ? built : join(here, '..', 'packs');
}

export function validatePack(p: unknown, where: string): Pack {
  const pack = p as Pack;
  const problems: string[] = [];
  if (!pack || typeof pack !== 'object') throw new Error(`${where}: not an object`);
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(pack.id ?? '')) problems.push('id must be lowercase-with-hyphens');
  for (const f of ['name', 'category', 'description'] as const) {
    if (typeof pack[f] !== 'string' || !pack[f].trim()) problems.push(`${f} is required`);
  }
  if (!Array.isArray(pack.rules) || !pack.rules.length) problems.push('rules must be a non-empty list');
  else {
    if (pack.rules.length > MAX_PACK_RULES) problems.push(`at most ${MAX_PACK_RULES} rules (every rule costs tokens in every session)`);
    pack.rules.forEach((r, i) => {
      if (typeof r !== 'string' || !r.trim()) problems.push(`rule ${i + 1} is empty`);
      else if (r.length > MAX_RULE_CHARS) problems.push(`rule ${i + 1} is over ${MAX_RULE_CHARS} chars: put long procedures in a skill`);
    });
  }
  if (problems.length) throw new Error(`${where}: ${problems.join('; ')}`);
  return pack;
}

export function listPacks(dir = packsDir()): Pack[] {
  if (!existsSync(dir)) return [];
  const packs: Pack[] = [];
  for (const entry of readdirSync(dir).sort()) {
    const full = join(dir, entry);
    const file = entry.endsWith('.json') ? full : statSync(full).isDirectory() ? join(full, 'pack.json') : null;
    if (!file || !existsSync(file)) continue;
    packs.push(validatePack(JSON.parse(readFileSync(file, 'utf8')), file));
  }
  return packs;
}

export function getPack(id: string, dir = packsDir()): Pack | undefined {
  return listPacks(dir).find((p) => p.id === id);
}

const origin = (id: string) => `pack:${id}`;

/**
 * Add a pack's rules as approved rules. Rules the developer rejected before
 * stay rejected, so re-adding a pack never brings back something they removed.
 */
export function addPack(db: Db, pack: Pack): number {
  const now = new Date().toISOString();
  const insert = db.prepare(
    `INSERT OR IGNORE INTO rules (key, text, status, scope, kind, kind_source, kind_reason, origin, created_at, updated_at)
     VALUES (?, ?, 'approved', 'global', 'preference', 'pack', ?, ?, ?, ?)`,
  );
  let added = 0;
  transaction(db, () => {
    for (const rule of pack.rules) {
      const res = insert.run(`${origin(pack.id)}:${normalizeKey(rule)}`, rule, `from the ${pack.name} pack`, origin(pack.id), now, now);
      added += Number(res.changes);
    }
  });
  return added;
}

/** Remove a pack's rules, but remember the ones the developer rejected. */
export function removePack(db: Db, id: string): number {
  return Number(db.prepare(`DELETE FROM rules WHERE origin = ? AND status <> 'rejected'`).run(origin(id)).changes);
}

/** Make the database match the chosen packs. */
export function syncPacks(db: Db, ids: string[], dir = packsDir()): { added: number; removed: number; unknown: string[] } {
  const catalog = new Map(listPacks(dir).map((p) => [p.id, p]));
  const unknown = ids.filter((id) => !catalog.has(id));
  const present = (db.prepare(`SELECT DISTINCT origin FROM rules WHERE origin LIKE 'pack:%'`).all() as { origin: string }[])
    .map((r) => r.origin.slice('pack:'.length));
  let removed = 0;
  for (const id of present) if (!ids.includes(id)) removed += removePack(db, id);
  let added = 0;
  for (const id of ids) {
    const pack = catalog.get(id);
    if (pack) added += addPack(db, pack);
  }
  return { added, removed, unknown };
}
