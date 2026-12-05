# Changelog

## 1.0.0-beta.1

First public beta. wont is a plugin for Claude Code that keeps long sessions cheap and makes your agent follow how you work.

### See and cut what your sessions cost
- **Token audit** (`/wont:tokens`): where your tokens went over the last 30 days, which sessions and which tool outputs cost the most.
- **Status line** (`wont statusline install`): context size of the current session in Claude Code's status bar, with a `/clear` hint once every turn re-sends a large context.
- **Token saver** (`/wont:saver on`): stops re-reading unchanged files, caps whole-file reads of large files, trims huge command output (the full output is saved to a file).
- **Handoff notes**: a new session starts with a short note on the last one (goal, latest requests, files changed, decisions, next steps, checks still failing), so `/clear` no longer loses the thread.

### Teach your agent once
- **`/wont:remember`**: state a rule ("use pnpm, not npm") and every new session follows it, globally or for one project.
- **"Remember this?"**: when you correct the agent in a way that sounds lasting, it asks once whether to remember it. Nothing is saved unless you say yes.
- **Learning from your sessions**: corrections and instructions you repeat across sessions become candidate rules you approve (`wont rules`, `wont approve`).

### Guidance while you work
- **Role packs** for 19 jobs (software engineer, accountant, teacher, ...): working standards plus 40 step-by-step procedures.
- **`/wont:guide`**: follow the procedure that fits your task as a live checklist.
- **`/wont:procedure`**: save your own (for example how your project releases).

### Other agents (base support)
- **Codex**: `wont install codex --write` adds hooks for your rules, procedures and "remember this?".
- **Cursor and AGENTS.md**: `wont export` writes your rules into `AGENTS.md` and a Cursor rule file.

### Privacy
Everything runs on your machine: one local database in `~/.wont`. No telemetry, no account, no network calls (the only exception is the opt-in `wont classify --llm`).

### Install
In a Claude Code session:
```
/plugin marketplace add shijasmon81/wont
/plugin install wont@wont
```
Claude desktop app or claude.ai, role packs only: upload `wont-roles.zip` (attached below) under Plugins → Add → Upload a plugin.

### Known limits
- Paraphrases with different words ("push straight" / "push directly") become separate rules.
- Learning from sessions needs an instruction repeated across sessions; `/wont:remember` is the quick way.
- Codex and Cursor support is basic: the token audit, saver, handoff notes and learning need Claude Code for now.

Please report problems as GitHub issues.
