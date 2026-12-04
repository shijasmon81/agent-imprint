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

/** Strip a SKILL.md's front matter, keeping the instructions. */
function skillBody(file: string): string {
  return readFileSync(file, 'utf8').replace(/^---\n[\s\S]*?\n---\n+/, '');
}

/**
 * One plugin with every role. A single small skill holds the role list;
 * each role's standards and procedures are separate files that Claude reads
 * only for the role the user picks, so unused roles cost no tokens.
 */
function buildAllRoles(packs: Pack[]): void {
  const out = join(PLUGINS, 'imprint-roles');
  const skill = join(out, 'skills', 'role-packs');
  mkdirSync(join(out, '.claude-plugin'), { recursive: true });
  writeFileSync(join(out, '.claude-plugin', 'plugin.json'), json({
    name: 'imprint-roles',
    displayName: 'imprint: all role packs',
    version: VERSION,
    description: `Standards and step-by-step procedures for ${packs.length} jobs in one plugin. Tell Claude your role, or several, and only those roles are loaded.`,
    author: AUTHOR,
    license: 'MIT',
    keywords: ['role-pack', 'roles', 'procedures', 'standards'],
  }));

  const rows: string[] = [];
  for (const p of packs) {
    const dir = join(skill, 'roles', p.id);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'standards.md'), standardsSkill(p).replace(/^---\n[\s\S]*?\n---\n+/, ''));
    for (const s of p.skills ?? []) writeFileSync(join(dir, `${s}.md`), skillBody(join(SRC, p.id, 'skills', s, 'SKILL.md')));
    rows.push(`| ${p.name} | ${p.category} | \`roles/${p.id}/\` | ${(p.skills ?? []).map((s) => `\`${s}.md\``).join(', ')} |`);
  }

  const names = packs.map((p) => p.name.toLowerCase());
  const description =
    `Working standards and step-by-step procedures for ${packs.length} jobs: ${names.join(', ')}. ` +
    'Use when the user states their role or roles, asks to choose or change roles, or does work that belongs to one of these roles.';
  if (description.length > 1024) throw new Error(`role-packs description is ${description.length} chars (max 1024)`);

  writeFileSync(join(skill, 'SKILL.md'), [
    '---',
    'name: role-packs',
    `description: ${description}`,
    '---',
    '',
    '# Role packs',
    '',
    '## Knowing the roles',
    '',
    'The user can have one role or several (for example "ML engineer and teacher").',
    '',
    "1. If the user's roles are clear from this conversation or from memory, use them.",
    '2. If not, and the task clearly belongs to one role, assume it and say so in one short line.',
    '3. If it is unclear, ask which role or roles fit, offering the closest few from the table below.',
    '4. When the user picks, adds, removes or changes roles, confirm the active roles in one line. If memory is available, offer to remember them for future chats.',
    "5. If the user's job is not in the table, say so plainly. Offer the closest role or roles, or to continue without a pack. Never invent a pack that does not exist.",
    '',
    '## Using the roles',
    '',
    "1. For each active role, read `roles/<role>/standards.md` and follow those standards for the rest of the conversation.",
    "2. For each task, find the active role it belongs to. If one of that role's procedures matches, read that procedure file and follow its steps.",
    '3. If two active roles disagree on a standard, follow the role the current task belongs to. If that is unclear, ask.',
    '4. Read only the files of active roles. Do not load other roles.',
    "5. The user's own instructions always win over any standard.",
    '',
    '## Roles',
    '',
    '| Role | Category | Folder | Procedures |',
    '|---|---|---|---|',
    ...rows,
    '',
  ].join('\n'));

  execFileSync('zip', ['-q', '-r', '-X', join(RELEASES, 'imprint-roles.zip'), '.'], { cwd: out });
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

  buildAllRoles(packs);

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
      {
        name: 'imprint-roles',
        source: './plugins/imprint-roles',
        description: `All ${packs.length} role packs in one plugin: pick your role in the chat, and only that role's standards and procedures are loaded.`,
        category: 'productivity',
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
  console.log(`  Claude desktop uploads: releases/pack-<id>.zip, or releases/imprint-roles.zip for every role`);
  console.log(`  Claude Code plugins:    plugins/pack-<id>/ (listed in the marketplace)`);
}

build();
