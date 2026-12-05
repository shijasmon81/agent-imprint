/**
 * Builds every role pack in packs/<id>/ into:
 *   plugins/pack-<id>/        a Claude Code plugin (listed in the marketplace)
 *   releases/pack-<id>.zip    the same plugin as an archive to upload in the Claude desktop app
 *   plugin/packs/<id>.json    the catalog `ingrain profile` reads
 * and rewrites .claude-plugin/marketplace.json to list ingrain plus every pack.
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
/** Shown by Anthropic's plugin directory (the app itself does not use it yet). */
const LOGO = join(ROOT, 'assets', 'logo.png');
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
 * One plugin with every role, as ONE skill (/ingrain-roles:role <id>), so the
 * user picks a role by name, or Claude activates one when the work
 * clearly fits. A role's procedures are separate files beside its SKILL.md,
 * read only when a task needs them.
 */
function buildAllRoles(packs: Pack[]): void {
  const out = join(PLUGINS, 'ingrain-roles');
  mkdirSync(join(out, '.claude-plugin'), { recursive: true });
  writeFileSync(join(out, '.claude-plugin', 'plugin.json'), json({
    name: 'ingrain-roles',
    displayName: 'ingrain: all role packs',
    version: VERSION,
    description: `Standards and step-by-step procedures for ${packs.length} jobs. Pick your role, or several: /ingrain-roles:role teacher.`,
    author: AUTHOR,
    license: 'MIT',
    keywords: ['role-pack', 'roles', 'procedures', 'standards'],
    icon: './logo.png',
  }));
  cpSync(LOGO, join(out, 'logo.png'));

  for (const p of packs) {
    const dir = join(out, 'skills', 'role', 'roles', p.id);
    mkdirSync(dir, { recursive: true });
    const procedures: string[] = [];
    for (const s of p.skills ?? []) {
      const src = join(SRC, p.id, 'skills', s, 'SKILL.md');
      const desc = /\ndescription: (.+)\n/.exec(readFileSync(src, 'utf8'))![1]!;
      writeFileSync(join(dir, `${s}.md`), skillBody(src));
      procedures.push(`- \`${s}.md\`: ${desc}`);
    }
    writeFileSync(join(dir, 'ROLE.md'), [
      `# ${p.name} role`,
      '',
      `When this role is activated, confirm in one line ("${p.name} role active."). If memory is available, offer to remember the user's roles for future chats.`,
      '',
      '## Standards',
      '',
      'Follow these for the rest of the conversation:',
      '',
      ...p.rules.map((r) => `- ${r}`),
      '',
      '## Procedures',
      '',
      `When a task matches one of these, read the file (in \`roles/${p.id}/\`) and follow its steps:`,
      '',
      ...procedures,
      '',
      '## Learning the user\'s preferences',
      '',
      '- When the user corrects how you did this kind of work, decide whether it is a lasting preference (it would apply to future work, like a format, tone, tool or method) or a one-off instruction for this task.',
      `- For a lasting preference, if memory is available, ask once at the end of your reply: "Want me to remember that you prefer ... for your ${p.name} work?" Save it only if the user says yes.`,
      '- Never save one-off instructions or sensitive details (names of people or clients, personal data, figures).',
      '- Remembered preferences override the standards above.',
      '',
      '## Working with other roles',
      '',
      '- The user may activate several roles. Keep all of them active until the user removes one.',
      '- If two roles disagree on a standard, follow the role the current task belongs to. If that is unclear, ask.',
      "- The user's own instructions always win over any standard.",
      '',
    ].join('\n'));
  }


  // One skill for every role: its one-line description is all that is re-sent
  // on every turn (19 separate role skills cost ~600 tokens per turn). The
  // chosen role's standards and procedures are read only when it is used.
  const index = packs.map((p) => `- \`${p.id}\`: ${p.name}, ${p.description.toLowerCase()}`);
  writeFileSync(join(out, 'skills', 'role', 'SKILL.md'), [
    '---',
    'name: role',
    `description: Work standards and step-by-step procedures for ${packs.length} jobs (${packs.map((p) => p.id).join(', ')}). Use when the user names their job or picks a role.`,
    '---',
    '',
    'The role or roles to activate: $ARGUMENTS',
    '',
    'If none was given, ask in one short question which of these the user works as (they may pick several):',
    '',
    ...index,
    '',
    'For each chosen role, read `roles/<id>/ROLE.md` (beside this file) and follow it for the rest of the conversation. ' +
      'It holds the standards, a list of step-by-step procedures in the same folder, and how to learn the user\'s preferences.',
    '',
  ].join('\n'));

  execFileSync('zip', ['-q', '-r', '-X', join(RELEASES, 'ingrain-roles.zip'), '.'], { cwd: out });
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
      icon: './logo.png',
    }));
    cpSync(LOGO, join(out, 'logo.png'));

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

    const procedures = (p.skills ?? []).map((name) => {
      const text = readFileSync(join(skillsSrc, name, 'SKILL.md'), 'utf8');
      const description = /^description: (.+)$/m.exec(text)?.[1] ?? '';
      return { name, description, body: skillBody(join(skillsSrc, name, 'SKILL.md')).trim() };
    });
    writeFileSync(join(CATALOG, `${p.id}.json`), json({ ...p, procedures }));
    // -X: no extra file attributes, so the archive is the same on every build
    execFileSync('zip', ['-q', '-r', '-X', join(RELEASES, `pack-${p.id}.zip`), '.'], { cwd: out });
  }

  buildAllRoles(packs);

  writeFileSync(join(ROOT, '.claude-plugin', 'marketplace.json'), json({
    name: 'ingrain',
    description: 'ingrain: learns how you work from your AI agent sessions, role packs for 19 jobs, and a token saver',
    owner: AUTHOR,
    plugins: [
      {
        name: 'ingrain',
        source: './plugin',
        description: 'Learns how you work, in code or any field, from your sessions with AI agents. Adds role packs for 19 jobs, and saves tokens by keeping big or repeated content out of the context. Local-first.',
      },
      {
        name: 'ingrain-roles',
        source: './plugins/ingrain-roles',
        description: `All ${packs.length} role packs in one plugin: pick your roles with /ingrain-roles:role (for example /ingrain-roles:role teacher).`,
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
  console.log(`  Claude desktop uploads: releases/pack-<id>.zip, or releases/ingrain-roles.zip for every role`);
  console.log(`  Claude Code plugins:    plugins/pack-<id>/ (listed in the marketplace)`);
}

build();
