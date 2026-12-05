#!/usr/bin/env -S node --no-warnings
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { parseArgs } from 'node:util';
import { ingrainHome } from './paths.js';
import { getPack, listPacks, syncPacks } from './profile.js';
import { formatAudit, runAudit } from './audit.js';
import { DEFAULT_CONFIG, hooksEnabled, loadConfig, saveConfig, setSaverOption } from './config.js';
import { openDb } from './db.js';
import { handoffFor, previousSession } from './handoff.js';
import { HOOKS } from './hook.js';
import { claudeHookConfig, codexHookConfig, installClaudeHooks, installCodexHooks, installedHooks, installStatusLine, pluginStatus, removeStatusLine, uninstallClaudeHooks, uninstallCodexHooks, } from './install.js';
import { statusLine } from './statusline.js';
import { addProcedure, availableProcedures, findProcedure, ownProcedures, removeProcedure } from './procedures.js';
import { agentsBlock, cursorRule, removeBlock, upsertBlock } from './export.js';
import { collectStats } from './stats.js';
import { editRuleText, evidenceFor, getRule, listRules, reclassify, rememberRule, resetLearning, rulesForProject, scan, setRuleKind, setRuleStatus, } from './store.js';
const HELP = `ingrain: learns how you work (in code or any field) from your AI agent sessions

Usage:
  ingrain init                     Scan past sessions and show what was learned
  ingrain scan [--full]            Scan agent transcripts for new signals (--full: re-read all with current detection)
  ingrain rules [--status S|all] [--kind K|all]
                                   List rules (default: candidate preferences + unsure)
  ingrain show <id>                Show a rule, why it was classified, and its evidence
  ingrain remember <rule> [--project <path>]
                                   Teach a rule directly; approved at once
  ingrain export [all|agents|cursor] [--project <path>] [--dry-run] [--remove]
                                   Write your rules to AGENTS.md (Codex, Cursor) and a Cursor rule file
  ingrain ask on|off               Let the agent offer to remember a preference or suggest a role (default on)
  ingrain procedure list [--all]   Step-by-step procedures: yours and your roles' (--all: every role's)
  ingrain procedure show <name>    Print one procedure's steps
  ingrain procedure add <name> --description "..." [--project <path>] < steps.md
                                   Save your own procedure (e.g. how this project releases)
  ingrain procedure remove <name>  Delete one of your procedures
  ingrain statusline install|remove
                                   Show context size, rules and savings in Claude Code's status bar
  ingrain approve <id...> [--project <path>]
                                   Approve rules (global unless --project)
  ingrain reject <id...>           Reject rules
  ingrain edit <id> <text>         Reword a rule
  ingrain mark <id...> preference|task
                                   Override the classifier (your call is final)
  ingrain classify [--llm] [--all] [--model M]
                                   Re-run the offline classifier; with --llm, ask Claude
                                   to review undecided candidates (sends rule text and
                                   short evidence snippets to the Claude API)
  ingrain stats                    Corrections over time, injections, token cost

Role profile (a ready-made starting point for your job):
  ingrain profile list             Available role packs
  ingrain profile set <id...>      Use these packs (replaces the current choice)
  ingrain profile add|remove <id>  Add or remove one pack
  ingrain profile show             Your packs, their rules, and your learned rules
  ingrain profile mode pack|pack+learn|learn
                                   Which rules reach the agent (default pack+learn)

Token saver (off by default):
  ingrain saver on|off             Turn the token saver on or off
  ingrain saver status             Show saver settings
  ingrain saver set <key> <value>  Change a setting (see: ingrain saver status)
  ingrain saver reset              Restore default settings
  ingrain tokens [--days N]        Where your tokens went, and what the saver saved
  ingrain handoff                  Print the handoff note for this project's last session
  ingrain install claude-code|codex [--write]
                                   Print (or write) the hook config (codex: rules, procedures and offers)
  ingrain uninstall claude-code|codex
                                   Remove ingrain's hooks (your other settings are kept)
  ingrain disable | enable         Kill switch: hooks do nothing while disabled
  ingrain doctor                   Check the install and time each hook
  ingrain debug on|off             Log the shape of each hook call (no contents)
  ingrain hook <event>             Hook entry points (called by the agent)
`;
const STATUSES = ['candidate', 'approved', 'rejected'];
const KINDS = ['preference', 'task', 'unsure'];
const DEFAULT_KINDS = ['preference', 'unsure'];
function ids(args) {
    const out = args.map(Number).filter((n) => Number.isInteger(n) && n > 0);
    if (!out.length)
        fail('expected one or more rule ids');
    return out;
}
function fail(msg) {
    console.error(`ingrain: ${msg}`);
    process.exit(1);
}
function printRules(filter) {
    const rules = listRules(openDb(), filter);
    if (!rules.length)
        return console.log('  (none)');
    for (const r of rules) {
        const scope = r.scope === 'global' ? '' : `  [${r.scope}]`;
        const by = r.kindSource === 'heuristic' ? '' : `/${r.kindSource === 'pack' ? r.origin : r.kindSource}`;
        console.log(`#${String(r.id).padEnd(4)} ${r.status.padEnd(9)} ${(r.kind + by).padEnd(15)} x${String(r.evidence).padEnd(3)} ${r.text}${scope}`);
    }
}
function hiddenTaskCount() {
    return listRules(openDb(), { status: 'candidate', kinds: ['task'] }).length;
}
/** `ingrain debug on` writes the shape of each hook call (field names and sizes, never contents). */
function debugLog(event, stdin, out) {
    const flag = join(ingrainHome(), 'debug');
    if (!existsSync(flag))
        return;
    let shape = 'unparseable';
    try {
        const i = JSON.parse(stdin);
        const r = i.tool_response;
        shape = {
            tool: i.tool_name, source: i.source,
            response: typeof r === 'string' ? `string(${r.length})`
                : r && typeof r === 'object' ? Object.fromEntries(Object.entries(r).map(([k, v]) => [k, typeof v === 'string' ? `string(${v.length})` : typeof v])) : typeof r,
        };
    }
    catch { }
    appendFileSync(join(ingrainHome(), 'debug.log'), JSON.stringify({ ts: new Date().toISOString(), event, shape, outputChars: out.length }) + '\n');
}
async function readStdin() {
    const chunks = [];
    for await (const c of process.stdin)
        chunks.push(c);
    return Buffer.concat(chunks).toString('utf8');
}
async function main() {
    const { values, positionals } = parseArgs({
        allowPositionals: true,
        options: {
            status: { type: 'string' },
            kind: { type: 'string' },
            project: { type: 'string' },
            model: { type: 'string' },
            write: { type: 'boolean', default: false },
            llm: { type: 'boolean', default: false },
            days: { type: 'string' },
            all: { type: 'boolean', default: false },
            full: { type: 'boolean', default: false },
            force: { type: 'boolean', default: false },
            description: { type: 'string' },
            file: { type: 'string' },
            remove: { type: 'boolean', default: false },
            'dry-run': { type: 'boolean', default: false },
            help: { type: 'boolean', short: 'h' },
        },
    });
    const [cmd, ...rest] = positionals;
    if (values.help)
        return console.log(HELP);
    switch (cmd) {
        case undefined:
        case 'help':
            return console.log(HELP);
        case 'init':
        case 'scan': {
            const db = openDb();
            if (cmd === 'init')
                reclassify(db); // picks up classifier changes for existing data
            if (values.full) {
                const n = resetLearning(db);
                console.log(`Re-reading every transcript (${n} undecided candidate rule(s) cleared; approved and rejected rules kept).`);
            }
            const r = scan(db);
            console.log(`Scanned ${r.files} transcript(s): ${r.newSignals} new signal(s), ${r.newRules} new candidate rule(s).`);
            if (cmd === 'init') {
                console.log('\nCandidate rules (approve the ones that reflect how you work):');
                printRules({ status: 'candidate', kinds: DEFAULT_KINDS });
                const hidden = hiddenTaskCount();
                if (hidden)
                    console.log(`\n${hidden} one-off task instruction(s) hidden. See them: ingrain rules --kind task`);
                console.log('\nNext: ingrain approve <id...>   then   ingrain install claude-code');
                console.log('Unsure about some? ingrain classify --llm   (asks Claude to review them)');
            }
            return;
        }
        case 'rules': {
            const s = values.status ?? 'candidate';
            const k = values.kind;
            if (s !== 'all' && !STATUSES.includes(s))
                fail(`unknown status "${s}"`);
            if (k && k !== 'all' && !KINDS.includes(k))
                fail(`unknown kind "${k}"`);
            printRules({
                status: s === 'all' ? undefined : s,
                kinds: k === 'all' ? undefined : k ? [k] : s === 'candidate' ? DEFAULT_KINDS : undefined,
            });
            if (!k && s === 'candidate' && hiddenTaskCount())
                console.log(`\n(${hiddenTaskCount()} task instruction(s) hidden: --kind task)`);
            return;
        }
        case 'show': {
            const db = openDb();
            const [id] = ids(rest);
            const rule = getRule(db, id);
            if (!rule)
                fail(`no rule #${id}`);
            console.log(`#${rule.id} ${rule.text}`);
            console.log(`status: ${rule.status}  scope: ${rule.scope}  evidence: ${rule.evidence}`);
            console.log(`kind:   ${rule.kind} (decided by ${rule.kindSource})${rule.kindReason ? `\n        ${rule.kindReason}` : ''}\n`);
            for (const e of evidenceFor(db, rule.id))
                console.log(`  ${e.ts.slice(0, 10)} ${e.kind.padEnd(10)} ${e.text.slice(0, 100)}`);
            return;
        }
        case 'remember': {
            const said = rest.join(' ');
            if (!said.trim())
                fail('usage: ingrain remember <rule> [--project <path>]   e.g. ingrain remember "push straight to main"');
            const scope = values.project ?? 'global';
            const r = rememberRule(openDb(), said, scope);
            if (!r)
                fail('That is too short to be a rule. Say what to do, e.g. "use pnpm" or "keep replies short".');
            if (r.replaced)
                console.log(`Updated #${r.id} (was: "${r.replaced}")`);
            console.log(`Remembered #${r.id}: "${r.text}"`);
            console.log(`Approved for ${scope === 'global' ? 'every project' : scope}. New sessions start with it. Undo: ingrain reject ${r.id}`);
            return;
        }
        case 'approve':
        case 'reject': {
            const db = openDb();
            const targets = ids(rest);
            const status = cmd === 'approve' ? 'approved' : 'rejected';
            const n = setRuleStatus(db, targets, status, cmd === 'approve' ? (values.project ?? 'global') : undefined);
            console.log(`${status} ${n} rule(s).`);
            if (cmd === 'approve') {
                const tasks = targets.map((id) => getRule(db, id)).filter((r) => r?.kind === 'task');
                for (const r of tasks)
                    console.log(`  note: #${r.id} looks like a one-off task. It will be sent in every session.`);
            }
            return;
        }
        case 'edit': {
            const [id, ...words] = rest;
            if (!words.length)
                fail('usage: ingrain edit <id> <text>');
            if (!editRuleText(openDb(), ids([id])[0], words.join(' ')))
                fail(`no rule #${id}`);
            return console.log('Updated.');
        }
        case 'mark': {
            const kind = rest.at(-1);
            if (kind !== 'preference' && kind !== 'task')
                fail('usage: ingrain mark <id...> preference|task');
            const db = openDb();
            const n = ids(rest.slice(0, -1)).filter((id) => setRuleKind(db, id, kind, 'user', 'marked by you')).length;
            return console.log(`Marked ${n} rule(s) as ${kind}.`);
        }
        case 'classify': {
            const db = openDb();
            const n = reclassify(db);
            console.log(`Offline classifier: re-scored ${n} rule(s).`);
            if (!values.llm)
                return;
            try {
                // Loaded only here: hooks and every other command need no third-party packages,
                // so the Claude Code plugin works without `npm install`.
                const [{ DEFAULT_MODEL }, { llmReview }] = await Promise.all([import('./llm.js'), import('./review.js')]);
                const model = values.model ?? process.env.INGRAIN_MODEL ?? DEFAULT_MODEL;
                console.log(`Asking ${model} to review candidate rules...`);
                const r = await llmReview(db, { all: values.all, model });
                if (!r.sent)
                    return console.log('Nothing to review: all candidates are already decided (use --all to redo).');
                console.log(`Reviewed ${r.sent}: ${r.preferences} preference(s), ${r.tasks} one-off task(s).\n`);
                printRules({ status: 'candidate', kinds: ['preference'] });
            }
            catch (err) {
                const msg = err instanceof Error ? err.message : String(err);
                if (/Cannot find (package|module) '@anthropic-ai\/sdk|Cannot find (package|module) 'zod/.test(msg)) {
                    fail('the LLM review needs the Anthropic SDK. Run it from a clone of the repo after `npm install`.');
                }
                fail(`LLM review failed: ${msg}`);
            }
            return;
        }
        case 'stats': {
            const s = collectStats(openDb());
            console.log('Signals:', s.signalsByKind);
            console.log('Rules:  ', s.rulesByStatus);
            console.log('Kinds:  ', s.rulesByKind);
            console.log('\nCorrections per week:');
            for (const w of s.correctionsByWeek)
                console.log(`  ${w.week}  ${'#'.repeat(Math.min(w.count, 60))} ${w.count}`);
            console.log(`\nInjections: ${s.injections} (avg ~${s.avgInjectedTokens} tokens each)`);
            return;
        }
        case 'saver': {
            const sub = rest[0] ?? 'status';
            let cfg = loadConfig();
            if (sub === 'on' || sub === 'off') {
                cfg = { ...cfg, saver: { ...cfg.saver, enabled: sub === 'on' } };
                saveConfig(cfg);
                console.log(`Token saver ${sub === 'on' ? 'ON' : 'OFF'}.`);
                if (sub === 'on')
                    console.log('Make sure the hooks are installed: ingrain install claude-code --write');
                return;
            }
            if (sub === 'set') {
                const [, key, value] = rest;
                if (!key || value === undefined)
                    fail('usage: ingrain saver set <key> <value>');
                try {
                    cfg = setSaverOption(cfg, key, value);
                }
                catch (err) {
                    fail(err instanceof Error ? err.message : String(err));
                }
                saveConfig(cfg);
                return console.log(`${key} = ${JSON.stringify(cfg.saver[key])}`);
            }
            if (sub === 'reset') {
                saveConfig({ ...cfg, saver: { ...DEFAULT_CONFIG.saver, enabled: cfg.saver.enabled } });
                return console.log('Saver settings reset to defaults (on/off state kept).');
            }
            if (sub !== 'status')
                fail('usage: ingrain saver on|off|status|reset|set <key> <value>');
            console.log(`Token saver: ${cfg.saver.enabled ? 'ON' : 'OFF'}\n`);
            for (const [k, v] of Object.entries(cfg.saver)) {
                if (k === 'enabled')
                    continue;
                const def = DEFAULT_CONFIG.saver[k];
                console.log(`  ${k.padEnd(20)} ${String(v).padEnd(8)}${v === def ? '' : `  (default ${def})`}`);
            }
            return;
        }
        case 'profile': {
            const sub = rest[0] ?? 'show';
            let cfg = loadConfig();
            const db = openDb();
            if (sub === 'list') {
                const packs = listPacks();
                if (!packs.length)
                    return console.log('No role packs found.');
                let category = '';
                for (const p of packs.sort((a, b) => a.category.localeCompare(b.category) || a.id.localeCompare(b.id))) {
                    if (p.category !== category)
                        console.log(`\n${(category = p.category)}`);
                    const on = cfg.profile.packs.includes(p.id) ? '*' : ' ';
                    console.log(` ${on} ${p.id.padEnd(22)} ${p.description}`);
                }
                return console.log('\n* = in your profile.   Use: ingrain profile set <id...>');
            }
            if (sub === 'set' || sub === 'add' || sub === 'remove') {
                const ids = rest.slice(1);
                if (!ids.length)
                    fail(`usage: ingrain profile ${sub} <pack-id...>`);
                const next = sub === 'set' ? [...new Set(ids)]
                    : sub === 'add' ? [...new Set([...cfg.profile.packs, ...ids])]
                        : cfg.profile.packs.filter((p) => !ids.includes(p));
                const r = syncPacks(db, next);
                if (r.unknown.length)
                    fail(`unknown pack(s): ${r.unknown.join(', ')}. See: ingrain profile list`);
                cfg = { ...cfg, profile: { ...cfg.profile, packs: next } };
                saveConfig(cfg);
                console.log(`Profile: ${next.length ? next.join(', ') : '(none)'}   +${r.added} rule(s), -${r.removed} rule(s)`);
                if (sub !== 'remove')
                    console.log('New sessions start with these standards. Reject any you disagree with: ingrain reject <id>');
                return;
            }
            if (sub === 'mode') {
                const mode = rest[1];
                if (mode !== 'pack' && mode !== 'pack+learn' && mode !== 'learn')
                    fail('usage: ingrain profile mode pack|pack+learn|learn');
                saveConfig({ ...cfg, profile: { ...cfg.profile, mode } });
                return console.log(`Profile mode: ${mode}`);
            }
            if (sub !== 'show')
                fail('usage: ingrain profile list|set|add|remove|show|mode');
            console.log(`Packs: ${cfg.profile.packs.length ? cfg.profile.packs.map((id) => getPack(id)?.name ?? id).join(', ') : '(none, see: ingrain profile list)'}`);
            console.log(`Mode:  ${cfg.profile.mode}  (${{ pack: 'only pack standards reach the agent', 'pack+learn': 'pack standards + what ingrain learned from you; yours come first', learn: 'only what ingrain learned from you' }[cfg.profile.mode]})`);
            for (const id of cfg.profile.packs) {
                console.log(`\n${getPack(id)?.name ?? id} standards:`);
                printRules({ origin: `pack:${id}` });
            }
            console.log('\nLearned from you (approved):');
            printRules({ status: 'approved', origin: 'learned' });
            return;
        }
        case 'tokens': {
            const days = Number(values.days ?? 30);
            if (!Number.isFinite(days) || days <= 0)
                fail('--days must be a positive number');
            console.log(formatAudit(runAudit(openDb(), { days }), days, loadConfig().saver.enabled));
            return;
        }
        case 'handoff': {
            const s = loadConfig().saver;
            const prev = previousSession(openDb(), values.project ?? process.cwd(), undefined, {
                maxAgeHours: 24 * 7, minTokens: 0,
            });
            const note = handoffFor(prev);
            if (!note)
                return console.log('No recorded session for this project yet (sessions are recorded by the hooks).');
            console.log(note);
            if (!s.enabled)
                console.log('\n(Turn on the saver to have this injected automatically after /clear.)');
            return;
        }
        case 'install': {
            if (rest[0] === 'codex') {
                if (!values.write) {
                    console.log('Add this to ~/.codex/hooks.json (or rerun with --write):\n');
                    return console.log(JSON.stringify({ hooks: codexHookConfig() }, null, 2));
                }
                const { path, backup } = installCodexHooks();
                console.log(`Codex hooks written to ${path}${backup ? `\nBackup of the previous file: ${backup}` : ''}`);
                console.log('Next: in Codex, open /hooks and trust the two ingrain hooks. Codex skips new hooks until you do.');
                console.log('Codex then starts each session with your approved rules and procedures. Undo: ingrain uninstall codex');
                return;
            }
            if (rest[0] === 'cursor') {
                return console.log('Cursor reads rule files rather than ingrain hooks for now. Run: ingrain export cursor   (and ingrain export agents for AGENTS.md)');
            }
            if (rest[0] !== 'claude-code')
                fail('supported targets: claude-code, codex, cursor');
            if (!values.write) {
                console.log('Add this to ~/.claude/settings.json (or rerun with --write):\n');
                return console.log(JSON.stringify({ hooks: claudeHookConfig() }, null, 2));
            }
            const { path, backup } = installClaudeHooks();
            console.log(`Hooks written to ${path}${backup ? `\nBackup of your previous settings: ${backup}` : ''}`);
            console.log('Undo any time: ingrain uninstall claude-code   (or pause: ingrain disable)');
            return;
        }
        case 'uninstall': {
            if (rest[0] === 'codex') {
                const r = uninstallCodexHooks();
                return console.log(r.removed ? `Removed ${r.removed} ingrain hook(s) from ${r.path}. Your other hooks are unchanged.` : `No ingrain hooks in ${r.path}. Nothing changed.`);
            }
            if (rest[0] !== 'claude-code')
                fail('supported targets: claude-code, codex');
            const r = uninstallClaudeHooks();
            if (!r.removed)
                return console.log(`No ingrain hooks found in ${r.path}. Nothing changed.`);
            console.log(`Removed ${r.removed} ingrain hook(s) from ${r.path}. Your other settings are unchanged.`);
            if (r.backup)
                console.log(`Backup of the settings before uninstalling: ${r.backup}`);
            return;
        }
        case 'debug': {
            const flag = join(ingrainHome(), 'debug');
            if (rest[0] === 'on')
                writeFileSync(flag, '');
            else if (rest[0] === 'off')
                rmSync(flag, { force: true });
            else
                fail('usage: ingrain debug on|off');
            return console.log(`Debug logging ${rest[0]}: ${join(ingrainHome(), 'debug.log')} (field names and sizes only)`);
        }
        case 'statusline': {
            if (rest[0] === 'install') {
                try {
                    const r = installStatusLine(values.force);
                    console.log(`Status line added to ${r.path}. It shows in new sessions (or after /reload-plugins).`);
                    if (r.replaced)
                        console.log(`Replaced your previous status line: ${JSON.stringify(r.replaced)}`);
                    if (r.backup)
                        console.log(`Backup of your previous settings: ${r.backup}`);
                    console.log('Undo: ingrain statusline remove');
                }
                catch (err) {
                    fail(err.message);
                }
                return;
            }
            if (rest[0] === 'remove') {
                const r = removeStatusLine();
                return console.log(r.removed ? `Removed ingrain's status line from ${r.path}.` : 'No ingrain status line was set. Nothing changed.');
            }
            // Rendering: called by Claude Code on every refresh. Must never fail or print errors.
            try {
                process.stdout.write(statusLine(openDb(), await readStdin(), loadConfig()));
            }
            catch {
                process.stdout.write('ingrain');
            }
            return;
        }
        case 'procedure':
        case 'procedures': {
            const sub = cmd === 'procedures' ? 'list' : (rest[0] ?? 'list');
            const db = openDb();
            const cwd = process.cwd();
            const cfg = loadConfig();
            if (sub === 'list') {
                const procs = availableProcedures(db, cwd, cfg.profile.packs, values.all);
                if (!procs.length) {
                    return console.log('No procedures here yet. Add your own: ingrain procedure add <name> --description "..." < steps.md\n' +
                        'Or see every role\'s: ingrain procedure list --all');
                }
                for (const p of procs) {
                    const from = p.source === 'yours' ? (p.scope === 'global' ? 'yours' : 'yours, this project') : p.source;
                    console.log(`${p.name.padEnd(30)} ${from.padEnd(20)} ${p.description}`);
                }
                if (!values.all)
                    console.log('\nEvery role\'s procedures: ingrain procedure list --all');
                return;
            }
            if (sub === 'show') {
                const p = rest[1] ? findProcedure(db, cwd, rest[1]) : undefined;
                if (!p)
                    fail(`no procedure named "${rest[1] ?? ''}". See: ingrain procedure list --all`);
                return console.log(`# ${p.name}  (${p.source === 'yours' ? 'yours' : `role: ${p.source}`})\n${p.description}\n\n${p.body}`);
            }
            if (sub === 'add') {
                const name = rest[1];
                if (!name || !values.description) {
                    fail('usage: ingrain procedure add <name> --description "what it is for; use when ..." [--project <path>] (--file steps.md | < steps.md)');
                }
                const body = values.file ? readFileSync(values.file, 'utf8') : process.stdin.isTTY ? '' : await readStdin();
                try {
                    addProcedure(db, name, values.description, body, values.project ?? 'global');
                }
                catch (err) {
                    fail(err.message);
                }
                return console.log(`Saved procedure "${name}" for ${values.project ?? 'every project'}. New sessions are told it exists and follow it when a task matches.`);
            }
            if (sub === 'remove') {
                const n = rest[1] ? removeProcedure(db, rest[1], values.project) : 0;
                return console.log(n ? `Removed ${n} procedure(s) named "${rest[1]}".` : `None of your procedures is named "${rest[1] ?? ''}".`);
            }
            return fail('usage: ingrain procedure list [--all] | show <name> | add <name> --description "..." | remove <name>');
        }
        case 'export': {
            const target = rest[0] ?? 'all';
            if (!['all', 'agents', 'cursor'].includes(target))
                fail('usage: ingrain export [all|agents|cursor] [--project <path>] [--dry-run] [--remove]');
            const dir = values.project ?? process.cwd();
            const agentsPath = join(dir, 'AGENTS.md');
            const cursorPath = join(dir, '.cursor', 'rules', 'ingrain.mdc');
            const doAgents = target !== 'cursor';
            const doCursor = target !== 'agents';
            if (values.remove) {
                if (doAgents && existsSync(agentsPath)) {
                    const before = readFileSync(agentsPath, 'utf8');
                    const after = removeBlock(before);
                    if (after !== before) {
                        if (after.trim())
                            writeFileSync(agentsPath, after);
                        else
                            rmSync(agentsPath);
                        console.log(`Removed ingrain's section from ${agentsPath}.`);
                    }
                }
                if (doCursor && existsSync(cursorPath)) {
                    rmSync(cursorPath);
                    console.log(`Removed ${cursorPath}.`);
                }
                return;
            }
            const cfg = loadConfig();
            const db = openDb();
            const content = {
                rules: rulesForProject(db, dir, 100, cfg.profile.mode).map((r) => r.text),
                procedures: ownProcedures(db, dir),
            };
            if (!content.rules.length && !content.procedures.length) {
                return console.log('Nothing to export yet: no approved rules or procedures of your own apply here. Add one with /ingrain:remember.');
            }
            const summary = `${content.rules.length} rule(s), ${content.procedures.length} procedure(s)`;
            if (values['dry-run']) {
                if (doAgents)
                    console.log(`--- ${agentsPath} (ingrain section) ---\n${agentsBlock(content)}\n`);
                if (doCursor)
                    console.log(`--- ${cursorPath} ---\n${cursorRule(content)}`);
                return;
            }
            if (doAgents) {
                writeFileSync(agentsPath, upsertBlock(existsSync(agentsPath) ? readFileSync(agentsPath, 'utf8') : null, agentsBlock(content)));
                console.log(`AGENTS.md (read by Codex and Cursor): ${summary} in ingrain's section of ${agentsPath}. Your own text in it is untouched.`);
            }
            if (doCursor) {
                mkdirSync(dirname(cursorPath), { recursive: true });
                writeFileSync(cursorPath, cursorRule(content));
                console.log(`Cursor rule (applies to every request): ${cursorPath}`);
            }
            console.log('Rerun after changing rules. Undo: ingrain export --remove');
            return;
        }
        case 'ask': {
            const cfg = loadConfig();
            if (rest[0] !== 'on' && rest[0] !== 'off') {
                return console.log(`Ask to remember and suggest roles: ${cfg.askToRemember ? 'ON' : 'OFF'}   (ingrain ask on|off)`);
            }
            saveConfig({ ...cfg, askToRemember: rest[0] === 'on' });
            return console.log(rest[0] === 'on'
                ? 'When a message sounds like a lasting preference, the agent asks once whether to remember it, and when your work clearly fits a role you have not turned on, it mentions that role once.'
                : 'The agent will no longer offer to remember preferences or suggest roles. /ingrain:remember and /ingrain:guide still work.');
        }
        case 'disable':
        case 'enable': {
            const cfg = loadConfig();
            saveConfig({ ...cfg, enabled: cmd === 'enable' });
            return console.log(cmd === 'enable' ? 'ingrain hooks enabled.' : 'ingrain hooks disabled: they now do nothing. Re-enable: ingrain enable');
        }
        case 'doctor': {
            const cfg = loadConfig();
            const hooks = installedHooks();
            const plugin = pluginStatus();
            console.log(`Plugin:      ${plugin ? `${plugin.key} (${plugin.enabled ? 'enabled' : 'disabled in Claude Code'})` : 'not installed'}`);
            console.log(`Settings:    ${hooks.events.length ? `manual hooks in ${hooks.path}` : 'no manual hooks'}`);
            if (plugin?.enabled && hooks.events.length) {
                console.log('  PROBLEM: installed both as a plugin and as manual hooks, so every hook runs twice.');
                console.log('           Fix: ingrain uninstall claude-code');
            }
            if (!plugin && !hooks.events.length)
                console.log('  Not connected to Claude Code. See the README to install the plugin.');
            for (const p of hooks.missingScripts)
                console.log(`  PROBLEM: hook points to a missing file: ${p}  (reinstall or uninstall)`);
            console.log(`ingrain:     ${hooksEnabled(cfg) ? 'enabled' : 'DISABLED'}${process.env.INGRAIN_DISABLE === '1' ? ' (INGRAIN_DISABLE=1)' : ''}`);
            console.log(`Token saver: ${cfg.saver.enabled ? 'ON' : 'OFF'}`);
            const db = openDb();
            const sample = JSON.stringify({ session_id: 'doctor', cwd: process.cwd(), source: 'startup', tool_name: 'Read', tool_input: { file_path: 'package.json' }, tool_response: {} });
            for (const [name, fn] of Object.entries(HOOKS)) {
                if (name === 'stop')
                    continue; // would scan transcripts; not a health check
                const t0 = performance.now();
                try {
                    fn(db, sample);
                    console.log(`  hook ${name.padEnd(14)} ok   ${(performance.now() - t0).toFixed(1)} ms`);
                }
                catch (err) {
                    console.log(`  hook ${name.padEnd(14)} FAILED: ${err instanceof Error ? err.message : String(err)}`);
                }
            }
            db.prepare(`DELETE FROM reads WHERE session_id = 'doctor'`).run();
            db.prepare(`DELETE FROM sessions WHERE session_id = 'doctor'`).run();
            db.prepare(`DELETE FROM injections WHERE session_id = 'doctor'`).run();
            return;
        }
        case 'hook': {
            // Never break the agent session: swallow everything and exit 0.
            try {
                const stdin = await readStdin();
                if (!hooksEnabled(loadConfig()))
                    return; // kill switch
                const db = openDb();
                const handler = HOOKS[rest[0]];
                const out = handler ? handler(db, stdin) : '';
                debugLog(rest[0] ?? '', stdin, out);
                if (out)
                    process.stdout.write(out);
            }
            catch (err) {
                if (process.env.INGRAIN_DEBUG)
                    console.error(err);
            }
            return;
        }
        default:
            fail(`unknown command "${cmd}"\n\n${HELP}`);
    }
}
void main();
