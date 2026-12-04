/**
 * Builds every role pack in packs/<id>/ into:
 *   plugins/pack-<id>/        a Claude Code plugin (listed in the marketplace)
 *   releases/pack-<id>.zip    the same plugin as an archive to upload in the Claude desktop app
 *   plugin/packs/<id>.json    the catalog `imprint profile` reads
 * and rewrites .claude-plugin/marketplace.json to list imprint plus every pack.
 *
 * Run: npm run build:packs
 */
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { listPacks, type Pack } from '../src/profile.ts';

const ROOT = join(import.meta.dirname, '..');
const SRC = join(ROOT, 'packs');
const PLUGINS = join(ROOT, 'plugins');
const RELEASES = join(ROOT, 'releases');
const CATALOG = join(ROOT, 'plugin', 'packs');
const AUTHOR = { name: 'Shijasmon H' };
const VERSION = JSON.parse(readFileSync(join(ROOT, 'plugin', '.claude-plugin', 'plugin.json'), 'utf8')).version as string;

const json = (o: unknown) => JSON.stringify(o, null, 2) + '\n';

function checkSkill(dir: string, id: string): void {
  const file = join(dir, 'SKILL.md');
  if (!existsSync(file)) throw new Error(`${dir}: missing SKILL.md`);
  const m = /^---\nname: (.+)\ndescription: (.+)\n---\n/.exec(readFileSync(file, 'utf8'));
  if (!m) throw new Error(`${file}: needs front matter with name and description`);
  if (m[1] !== id) throw new Error(`${file}: name "${m[1]}" must match its folder "${id}"`);
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(id) || id.length > 64) throw new Error(`${file}: invalid skill name`);
  if (m[2]!.length > 1024) throw new Error(`${file}: description over 1024 chars`);
}

/** The pack's standards as a skill, so they also work where hooks don't run (Claude desktop, claude.ai). */
function standardsSkill(p: Pack): string {
  return [
    '---',
    `name: ${p.id}-standards`,
    `description: Working standards for ${/^[AEIOU]/i.test(p.name) ? 'an' : 'a'} ${p.name} (${p.description.toLowerCase()}). Use for any ${p.category.toLowerCase()} work so the result follows these standards.`,
    '---',
    '',
    `# ${p.name} standards`,
    '',
    'Follow these standards in this work:',
    '',
    ...p.rules.map((r) => `- ${r}`),
    '',
    "If the user's own instructions conflict with a standard, the user's instructions win.",
    '',
  ].join('\n');
}

function build(): void {
  const packs = listPacks(SRC);
  for (const dir of [PLUGINS, RELEASES, CATALOG]) {
    rmSync(dir, { recursive: true, force: true });
    mkdirSync(dir, { recursive: true });
  }

  // Skill names must be unique across packs: someone may install several packs together.
  const owner = new Map<string, string>();
  for (const p of packs) {
    for (const s of [...(p.skills ?? []), `${p.id}-standards`]) {
      if (owner.has(s)) throw new Error(`skill "${s}" is in both ${owner.get(s)} and ${p.id}: skill names must be unique`);
      owner.set(s, p.id);
    }
    if ((p.skills ?? []).length < 2) throw new Error(`packs/${p.id}: needs at least 2 procedures (skills)`);
  }

  for (const p of packs) {
    const out = join(PLUGINS, `pack-${p.id}`);
    mkdirSync(join(out, '.claude-plugin'), { recursive: true });
    writeFileSync(join(out, '.claude-plugin', 'plugin.json'), json({
      name: `pack-${p.id}`,
      displayName: `${p.name} pack`,
      version: VERSION,
      description: `${p.name} role pack: ${p.description}. Standards and step-by-step procedures as skills.`,
      author: AUTHOR,
      license: 'MIT',
      keywords: ['role-pack', p.category.toLowerCase(), p.id],
    }));

    const skillsSrc = join(SRC, p.id, 'skills');
    const declared = p.skills ?? [];
    const found = existsSync(skillsSrc) ? readdirSync(skillsSrc).sort() : [];
    if (JSON.stringify(declared.slice().sort()) !== JSON.stringify(found)) {
      throw new Error(`packs/${p.id}: pack.json skills ${JSON.stringify(declared)} do not match skills/ folders ${JSON.stringify(found)}`);
    }
    for (const s of found) {
      checkSkill(join(skillsSrc, s), s);
      cpSync(join(skillsSrc, s), join(out, 'skills', s), { recursive: true });
    }
    mkdirSync(join(out, 'skills', `${p.id}-standards`), { recursive: true });
    writeFileSync(join(out, 'skills', `${p.id}-standards`, 'SKILL.md'), standardsSkill(p));

    writeFileSync(join(CATALOG, `${p.id}.json`), json(p));
    // -X: no extra file attributes, so the archive is the same on every build
    execFileSync('zip', ['-q', '-r', '-X', join(RELEASES, `pack-${p.id}.zip`), '.'], { cwd: out });
  }

  writeFileSync(join(ROOT, '.claude-plugin', 'marketplace.json'), json({
    name: 'imprint',
    description: 'imprint: learns how you work from your AI agent sessions, role packs for 19 jobs, and a token saver',
    owner: AUTHOR,
    plugins: [
      {
        name: 'imprint',
        source: './plugin',
        description: 'Learns how you work, in code or any field, from your sessions with AI agents. Adds role packs for 19 jobs, and saves tokens by keeping big or repeated content out of the context. Local-first.',
      },
      ...packs.map((p) => ({
        name: `pack-${p.id}`,
        source: `./plugins/pack-${p.id}`,
        description: `${p.name} role pack: ${p.description}.`,
        category: p.category.toLowerCase(),
      })),
    ],
  }));

  console.log(`Built ${packs.length} pack(s): ${packs.map((p) => p.id).join(', ')}`);
  console.log(`  Claude desktop uploads: releases/pack-<id>.zip`);
  console.log(`  Claude Code plugins:    plugins/pack-<id>/ (listed in the marketplace)`);
}

build();
