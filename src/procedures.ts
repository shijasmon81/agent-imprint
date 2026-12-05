import type { Db } from './db.ts';
import { contentTokens } from './learn.ts';
import { listPacks, type Pack } from './profile.ts';

/**
 * Procedures: step-by-step ways of doing a kind of work. They come from two
 * places: the role packs (bug fix workflow, month-end close, lesson plan, ...)
 * and the person's own ("how we release this project"), saved with
 * `ingrain procedure add`. Agents read one when a task matches and follow it
 * as a visible checklist (/ingrain:guide).
 */

export interface Procedure {
  name: string;
  description: string;
  body: string;
  /** 'yours' for the person's own; otherwise the pack id. */
  source: string;
  scope: string;
}

const NAME = /^[a-z0-9]+(-[a-z0-9]+)*$/;
export const MAX_BODY = 8_000;

const inScope = `(scope = 'global' OR scope = ? OR ? LIKE scope || '/%')`;

export function ownProcedures(db: Db, cwd: string): Procedure[] {
  return (
    db.prepare(`SELECT name, description, body, scope FROM procedures WHERE ${inScope} ORDER BY name`).all(cwd, cwd) as {
      name: string; description: string; body: string; scope: string;
    }[]
  ).map((p) => ({ ...p, source: 'yours' }));
}

export function packProcedures(packs: Pack[]): Procedure[] {
  return packs.flatMap((p) =>
    (p.procedures ?? []).map((x) => ({ name: x.name, description: x.description, body: x.body, source: p.id, scope: 'global' })),
  );
}

/**
 * What applies here: the person's own procedures, then those of their active
 * role packs; with `all`, every pack's. A project procedure wins over a global
 * one of the same name, and the person's own over a pack's.
 */
export function availableProcedures(db: Db, cwd: string, activePacks: string[], all = false): Procedure[] {
  const packs = listPacks().filter((p) => all || activePacks.includes(p.id));
  const own = ownProcedures(db, cwd).sort((a, b) => b.scope.length - a.scope.length); // most specific first
  const seen = new Set<string>();
  return [...own, ...packProcedures(packs)].filter((p) => !seen.has(p.name) && !!seen.add(p.name));
}

export function findProcedure(db: Db, cwd: string, name: string): Procedure | undefined {
  return availableProcedures(db, cwd, [], true).find((p) => p.name === name);
}

export function addProcedure(db: Db, name: string, description: string, body: string, scope = 'global'): void {
  if (!NAME.test(name)) throw new Error('name must be lowercase-with-hyphens, e.g. "release" or "weekly-report"');
  if (!description.trim()) throw new Error('add a one-line description: what it is for and when to use it');
  if (!body.trim()) throw new Error('the procedure has no steps');
  if (body.length > MAX_BODY) throw new Error(`keep it under ${MAX_BODY} characters; agents read it whole`);
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO procedures (name, scope, description, body, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(name, scope) DO UPDATE SET description = excluded.description, body = excluded.body, updated_at = excluded.updated_at`,
  ).run(name, scope, description.trim(), body.trim(), now, now);
}

/**
 * Remove one of the person's procedures. With a scope, exactly that one;
 * without, only the one that applies at `cwd` (this project's, else the
 * global one), never same-named procedures of other projects.
 */
export function removeProcedure(db: Db, name: string, scope?: string, cwd = process.cwd()): number {
  if (scope) return Number(db.prepare(`DELETE FROM procedures WHERE name = ? AND scope = ?`).run(name, scope).changes);
  const here = db
    .prepare(`SELECT id FROM procedures WHERE name = ? AND ${inScope} ORDER BY length(scope) DESC LIMIT 1`)
    .get(name, cwd, cwd) as { id: number } | undefined;
  return here ? Number(db.prepare(`DELETE FROM procedures WHERE id = ?`).run(here.id).changes) : 0;
}

/** The short list new sessions get, so the agent knows these exist without reading them. */
export function procedureIndex(procs: Procedure[], limit = 12): string {
  if (!procs.length) return '';
  const lines = procs.slice(0, limit).map((p) => `- ${p.name} (${p.source === 'yours' ? 'yours' : p.source}): ${p.description}`);
  return [
    'Procedures for this work. When a task matches one, run `ingrain procedure show <name>` and follow its steps, ' +
      'showing them as a short checklist (✓ done, → now, ☐ to do) as you go:',
    ...lines,
  ].join('\n');
}

/**
 * The role whose work a message most clearly describes, for a one-time
 * suggestion. Matches the message against each role's description and the
 * "Use when ..." part of its procedures, counting only words specific to a
 * few roles. Needs two such words, so ordinary messages suggest nothing.
 */
export function suggestRole(prompt: string, packs: Pack[] = listPacks()): Pack | null {
  const vocab = new Map<string, Set<string>>();
  for (const p of packs) {
    const text = [p.name, p.description, ...(p.procedures ?? []).map((x) => x.description)].join(' ');
    for (const w of contentTokens(text)) vocab.set(w, (vocab.get(w) ?? new Set()).add(p.id));
  }
  const words = contentTokens(prompt);
  let best: { pack: Pack; score: number } | null = null;
  let tie = false;
  for (const p of packs) {
    let score = 0;
    for (const w of words) {
      const owners = vocab.get(w);
      if (owners?.has(p.id) && owners.size <= 2) score += 1;
    }
    if (!best || score > best.score) {
      best = { pack: p, score };
      tie = false;
    } else if (score === best.score) tie = true;
  }
  return best && best.score >= 2 && !tie ? best.pack : null;
}
