<p align="center"><img src="assets/logo-wordmark.svg" alt="ingrain" width="330"></p>

# ingrain

**Your AI agent learns how you work, and stops wasting tokens on its own context.**

ingrain learns your standards from what you do, not what you write down, and teaches them to your AI agents.

No hand-written `CLAUDE.md` / `AGENTS.md`. ingrain watches how you work with coding agents
(corrections you make, tool calls you block, edits you change) and turns repeated behavior into
rules. You approve them, and every new session starts with them.

```
observe → learn rule → you approve → inject → measure
```

- **Local-first.** Everything stays in `~/.ingrain/ingrain.db`. No telemetry, no network calls.
- **Transparent.** Every rule shows the evidence behind it. Nothing is injected without your approval.
- **Cheap.** Detection is heuristic (no LLM). Injection only sends approved rules for the current project.

## Install

**Claude Code (plugin):** in a session, run

```
/plugin install ingrain --marketplace shijasmon81/ingrain
```

or from a terminal:
```sh
claude plugin marketplace add shijasmon81/ingrain
claude plugin install ingrain@ingrain
```
Then start a new session. `/ingrain:status`, `/ingrain:tokens`, `/ingrain:rules`, `/ingrain:remember`, `/ingrain:guide`, `/ingrain:procedure` and `/ingrain:saver` are available,
and the agent can run `ingrain` while the plugin is enabled. Requires Node 22.13+.

For the `ingrain` command in your own terminal, from a clone: `npm install && npm run build && npm link`.

**Without the plugin system:** `ingrain install claude-code --write` adds the hooks to `~/.claude/settings.json`
(timestamped backup first; `ingrain uninstall claude-code` removes only ingrain's hooks).

**Safety:** `ingrain disable` turns every hook into a no-op instantly; `INGRAIN_DISABLE=1` does the same per shell.
Hooks never block your session: any error is swallowed. `ingrain doctor` checks the install.

## First run

```sh
ingrain init                 # scan past sessions, list candidate rules (one-off tasks are hidden)
ingrain show 3               # the evidence and reasoning behind rule #3
ingrain approve 3 5          # approve the ones that are really you
ingrain classify --llm       # optional: Claude reviews undecided rules (needs ANTHROPIC_API_KEY)
```

## Role packs

A ready-made starting point for a job, so ingrain is useful on day one: 19 roles across engineering, data, product, design, business, finance, sales, support, people, research and education. Each pack has up to 15 short
**standards** (loaded every session) and **procedures** as skills (loaded only when relevant, so they cost no
tokens until used).

| Pack | Category | Standards | Procedures |
|---|---|---|---|
| `business-analyst` | Business | 8 | process mapping, requirements gathering |
| `data-scientist` | Data | 10 | analysis checklist, results report |
| `ml-engineer` | Data | 9 | model card, model release checklist |
| `ux-designer` | Design | 8 | design handoff, usability test plan |
| `teacher` | Education | 8 | lesson plan, rubric |
| `devops-engineer` | Engineering | 10 | incident response, production deploy |
| `frontend-engineer` | Engineering | 10 | accessibility check, ui component build |
| `qa-engineer` | Engineering | 8 | bug report, test plan |
| `software-engineer` | Engineering | 10 | bug fix workflow, code review, pull request description |
| `accountant` | Finance | 10 | bank reconciliation, expense review, month end close |
| `financial-analyst` | Finance | 9 | forecast model, variance analysis |
| `engineering-manager` | Management | 9 | incident review, one on one, weekly status update |
| `project-manager` | Management | 9 | project kickoff, risk review |
| `customer-support` | Operations | 8 | escalation handoff, support reply |
| `hr-recruiter` | People | 8 | job description, structured interview |
| `product-manager` | Product | 9 | feature prioritization, product requirements doc |
| `researcher` | Research | 8 | literature review, paper structure |
| `marketing-manager` | Sales & Marketing | 8 | campaign brief, campaign performance report |
| `sales-executive` | Sales & Marketing | 8 | discovery call prep, follow up email |

**In Claude Code**, with learning:
```sh
ingrain profile set software-engineer      # pack standards become rules; reject any you disagree with
ingrain profile mode pack+learn            # pack | pack+learn (default) | learn
ingrain profile show
```
Learned rules always come before pack rules, and a pack rule you reject stays rejected even if you re-add the pack.
Install a pack's procedures as a plugin too: `claude plugin install pack-software-engineer@ingrain`.

**In the Claude desktop app or claude.ai** (any role, no terminal needed): go to *Plugins → Add → Upload a plugin*
and upload from the [`releases/`](releases/) folder:
- `ingrain-roles.zip`: **every role in one plugin.** Pick your role in a chat with `/ingrain-roles:role teacher`
  (or several: `/ingrain-roles:role teacher, researcher`), or just say what you do. Claude also activates a role when
  the work clearly fits. Only the chosen role's standards are read, and its procedures only when a task needs them,
  so 19 roles cost about 100 tokens per turn, not 600. With memory on, Claude can remember your roles across chats, and when you
  correct it in a way that looks like a lasting preference, it asks whether to remember it (saved only if you agree).
  Want a fixed role per workspace? Put "My role: teacher" in a Claude Project's instructions.
- or `pack-<id>.zip` for a single role. The standards and procedures become skills Claude uses in your chats.
(Learning needs Claude Code; uploaded packs give you the standards and procedures.)

**Add a pack:** create `packs/<id>/pack.json` and `packs/<id>/skills/<skill>/SKILL.md`, then `npm run build:packs`.
The build validates it, generates the plugin and the zip, and adds it to the marketplace.

## Commands

| Command | What it does |
|---|---|
| `init` / `scan [--full]` | Ingest agent transcripts (incremental; `--full` re-reads all with the current detection) |
| `rules [--status candidate\|approved\|rejected\|all]` | List rules with evidence counts |
| `show <id>` | Rule plus the signals behind it |
| `remember <rule> [--project <path>]` | Teach a rule directly (`/ingrain:remember push straight to main`); approved at once |
| `ask on\|off` | When a message sounds like a lasting preference ("never use emojis in commits"), the agent asks once whether to remember it. On by default; nothing is saved unless you say yes |
| `statusline install\|remove` | Show context size, active rules and savings in Claude Code's status bar, e.g. `ingrain · ctx 312k, re-sent every turn · /clear keeps your progress · 3 rules`. Never replaces a status line you already have unless you add `--force` |
| `approve <id...> [--project <path>]` | Approve globally or for one project |
| `reject <id...>` / `edit <id> <text>` | Curate rules |
| `stats` | Corrections per week, injections, token cost |
| `classify [--llm] [--all]` | Re-score rules; `--llm` asks Claude to review undecided ones (opt-in, sends rule text and short snippets) |
| `mark <id...> preference\|task` | Override the classifier; your decision is final |
| `saver on\|off\|status\|set` | Token saver |
| `tokens [--days N]` | Token audit |
| `handoff` | Print the handoff note for this project's last session |
| `profile list\|set\|add\|remove\|show\|mode` | Role packs |
| `procedure list [--all]` / `show <name>` | Step-by-step procedures: yours and your roles' (`--all`: every role's) |
| `procedure add <name> --description "..." [--project <path>] < steps.md` / `remove <name>` | Save your own procedure, e.g. how this project releases |
| `export [all\|agents\|cursor] [--project <path>] [--dry-run] [--remove]` | Write your approved rules and own procedures for Codex and Cursor (see below) |
| `disable` / `enable` / `doctor` / `debug on\|off` | Safety and diagnostics |

## Guidance while you work

ingrain keeps step-by-step procedures for the work you do: 40 from the role packs (bug fix workflow, code review, month-end close, bank reconciliation, ...) and your own.

- **`/ingrain:guide`** picks the procedure that fits what you are doing and shows it as a checklist that updates as the work moves: `✓ Reproduce · ✓ Root cause · → Fix · ☐ Prove it · ☐ Report`. A step that does not apply is marked `–` with a reason, never skipped silently.
- **`/ingrain:procedure`** saves your own, for example "how we release this project". It drafts the steps with you, asks you to confirm, and saves them for one project or everywhere. New sessions are told which procedures exist (names only, so it costs a few lines) and the agent reads one when a task matches.
- **Role suggestions.** With no role chosen, when a message clearly describes one role's work (fixing a failing test, reconciling a bank statement), the agent mentions that role once per session, with the command to turn it on. Ordinary messages suggest nothing. `ingrain ask off` stops these suggestions and the offers to remember preferences.

## Codex, Cursor and other agents (base support)

Claude Code gets everything. Codex and Cursor get your rules and procedures today; the rest is listed below as work to do.

| | Claude Code | Codex | Cursor |
|---|---|---|---|
| Your rules and procedures | ✓ hooks | ✓ hooks (`ingrain install codex --write`) and `AGENTS.md` | ✓ `.cursor/rules/ingrain.mdc` and `AGENTS.md` |
| "Remember this?" and role suggestions | ✓ | ✓ | – |
| `/ingrain:remember`, `/ingrain:guide` | ✓ | – (use `ingrain remember`, `ingrain procedure show`) | – (same) |
| Token audit, learning from sessions, handoff notes, context warnings | ✓ | – | – |
| Token saver (capped reads, trimmed output) | ✓ | – | – |

**Codex:** `ingrain install codex --write` adds two hooks to `~/.codex/hooks.json` (your own hooks are kept): new sessions start with your approved rules and procedures, and the agent can offer to remember a preference. Codex runs a new hook only after you trust it: open `/hooks` in Codex once and trust the two ingrain hooks. Undo: `ingrain uninstall codex`.

**Cursor and anything that reads `AGENTS.md`:** `ingrain export` writes your approved rules and your own procedures into a marked section of `AGENTS.md` (Codex and Cursor both read it; the rest of the file is left exactly as it is) and into `.cursor/rules/ingrain.mdc`, a Cursor rule with `alwaysApply: true`. Re-run it after you approve or remember new rules; `--dry-run` previews, `--remove` takes it back out.

**Areas to improve**

- **Codex transcripts:** the token audit, learning and handoff notes read session transcripts. Codex documents that its transcript format "isn't a stable interface", so ingrain does not parse it yet. Next step: a Codex adapter beside `src/adapters/claude-code.ts`, tested against real Codex sessions.
- **Codex token saver:** Codex's `PreToolUse`/`PostToolUse` can rewrite a command or replace its output, so capped output and repeated-read blocking are possible, but its tools differ from Claude Code's (no separate Read tool). Needs its own design and real-session testing.
- **Codex skills:** Codex has plugins of its own (`.codex-plugin/plugin.json`); packaging `/ingrain:remember` and `/ingrain:guide` as a Codex plugin would make them first-class there.
- **Cursor hooks:** Cursor has hooks, but its public hooks page could not be verified (it redirects off cursor.com), and reports say its prompt hook can only allow or block, not add context. Rule files are the reliable path until that is confirmed.
- **Not tested on a real Codex or Cursor install yet.** The Codex hooks follow OpenAI's documented input and output fields and are covered by tests with that input; please report anything that behaves differently.

## Handoff notes

When a session starts, ingrain gives the agent a short note on your last session in the same project, so it picks up where you left off without re-reading old history. The note is built on your machine from the transcript, with no LLM call. It holds:

- your original goal and latest requests
- the files changed and the git branch
- where the agent left off
- the decisions and next steps the agent mentioned
- tests, builds, type checks or lint runs that were still failing

| Setting | Default | What it does |
|---|---|---|
| `handoff` | `always` | `always`: every new session; `clear`: only after `/clear`; `off`: never |
| `handoffMaxAgeHours` | `12` | Ignore sessions older than this |
| `handoffMinTokens` | `10000` | Ignore sessions smaller than this |

Change one with `ingrain saver set handoff clear`. Run `ingrain handoff` to see the note the next session will get.

## Signals (v0.1)

| Signal | Source | Becomes |
|---|---|---|
| Correction ("no, use fetch not axios") | your prompt after an agent turn | `Use fetch instead of axios` |
| Blocked shell command | rejected tool call | ``Ask before running `npm install` `` |
| Edit you changed before accepting | `userModified` edits | stored for v0.2 diff learning |

## Supported agents

- [x] Claude Code
- [ ] Codex CLI
- [ ] MCP server (any MCP-capable agent)
- [ ] GitHub Copilot

## Roadmap

- **v0.2**: learn style rules from agent-output vs. committed-code diffs; Codex adapter;
  optional trimming of large MCP tool outputs.
- **v0.3**: rule compliance checking (did the agent follow it?), auto-retire unused rules;
  MCP server; adapter plugin interface.
- **Later**: compile stable rules into linters / pre-commit hooks so they cost zero tokens.

## Development

```sh
npm test          # node:test, runs TypeScript directly
npm run typecheck
INGRAIN_HOME=/tmp/ingrain-dev node src/cli.ts init   # isolated database
```

## License

MIT © Shijasmon H. See [LICENSE](LICENSE).
