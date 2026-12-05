import { closeSync, fstatSync, openSync, readSync } from 'node:fs';
/**
 * Handoff notes let a developer /clear an expensive session without losing
 * the thread: the next session starts with a ~1k-token summary instead of
 * re-reading 100k+ tokens of history. Built locally from the transcript, so
 * it is free and needs no LLM.
 */
const MAX_NOTE = 3_500;
/** Lines in the agent's replies that carry decisions, loose ends or next steps. */
const KEY_LINE = /^(next( step)?s?\b|then\b|todo\b|remaining\b|left to do\b|loose end|decided\b|decision\b|we('ll| will| decided)\b|i('d| would) (fix|do|suggest|recommend)|blocked\b|open question)|\b(next step|to-?do|loose end|we decided|decided to|agreed to|still failing|not done yet|left to do)\b/i;
/** Only checks whose failure means unfinished work: tests, builds, type checks, linters. */
const CHECK_CMD = /\b(test|tests|build|lint|typecheck|tsc|pytest|jest|vitest|mocha|cargo|go (test|build|vet)|mvn|gradle|make|validate|eslint|ruff|mypy)\b/;
const EDIT_TOOLS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit']);
function clip(s, n) {
    const t = s.replace(/\s+/g, ' ').trim();
    return t.length > n ? `${t.slice(0, n - 1)}…` : t;
}
function isRealPrompt(c) {
    return typeof c === 'string' && !!c.trim() && !c.trimStart().startsWith('<');
}
function firstLine(content) {
    const text = typeof content === 'string'
        ? content
        : Array.isArray(content) ? content.map((c) => (typeof c?.text === 'string' ? c.text : '')).join('\n') : '';
    const line = text.split('\n').find((l) => l.trim()) ?? '';
    return clip(line, 160);
}
/** Up to 5 distinct short lines that read like a decision or a next step. */
function keyLines(texts) {
    const out = [];
    for (const t of texts) {
        for (const raw of t.split('\n')) {
            const line = clip(raw.replace(/^[\s>*#-]*(\d+\.)?\s*/, '').replace(/\*\*/g, ''), 200);
            if (line.length < 12 || !KEY_LINE.test(line) || out.includes(line))
                continue;
            out.push(line);
        }
    }
    return out.slice(-5);
}
export function buildHandoff(transcript) {
    const prompts = [];
    const files = [];
    let lastAgentText = '';
    let branch = '';
    const agentTexts = [];
    const bashById = new Map();
    const failing = new Map(); // command -> first line of its error
    for (const line of transcript.split('\n')) {
        if (!line.trim())
            continue;
        let e;
        try {
            e = JSON.parse(line);
        }
        catch {
            continue;
        }
        if (e.isSidechain || e.isMeta)
            continue;
        if (e.gitBranch)
            branch = e.gitBranch;
        if (e.type === 'user') {
            const c = e.message?.content;
            const text = isRealPrompt(c)
                ? c
                : Array.isArray(c)
                    ? c.filter((b) => b.type === 'text' && isRealPrompt(b.text)).map((b) => b.text).join('\n')
                    : '';
            if (text)
                prompts.push(text);
            if (Array.isArray(c)) {
                for (const b of c) {
                    const cmd = b?.type === 'tool_result' ? bashById.get(b.tool_use_id) : undefined;
                    if (!cmd)
                        continue;
                    if (b.is_error)
                        failing.set(cmd, firstLine(b.content));
                    else
                        failing.delete(cmd);
                }
            }
        }
        else if (e.type === 'assistant' && Array.isArray(e.message?.content)) {
            for (const b of e.message.content) {
                if (b.type === 'text' && b.text?.trim()) {
                    lastAgentText = b.text;
                    agentTexts.push(b.text);
                }
                if (b.type === 'tool_use' && b.name === 'Bash' && typeof b.input?.command === 'string' && CHECK_CMD.test(b.input.command)) {
                    bashById.set(b.id, clip(b.input.command, 120));
                }
                if (b.type === 'tool_use' && EDIT_TOOLS.has(b.name)) {
                    const f = b.input?.file_path ?? b.input?.notebook_path;
                    if (typeof f === 'string') {
                        const i = files.indexOf(f);
                        if (i >= 0)
                            files.splice(i, 1);
                        files.push(f);
                    }
                }
            }
        }
    }
    if (!prompts.length)
        return null;
    const parts = [
        'Handoff from your previous session in this project (written by ingrain, so you can continue without the old context):',
        `- Original goal: ${clip(prompts[0], 300)}`,
    ];
    const recent = prompts.slice(1).slice(-3);
    if (recent.length)
        parts.push(`- Latest requests:\n${recent.map((p) => `  - ${clip(p, 200)}`).join('\n')}`);
    if (files.length)
        parts.push(`- Files changed: ${files.slice(-15).join(', ')}`);
    if (branch)
        parts.push(`- Git branch: ${branch}`);
    if (lastAgentText)
        parts.push(`- Where it left off: ${clip(lastAgentText, 700)}`);
    const keys = keyLines(agentTexts.slice(-4, -1));
    if (keys.length)
        parts.push(`- Decisions and next steps mentioned earlier:\n${keys.map((k) => `  - ${k}`).join('\n')}`);
    if (failing.size) {
        const f = [...failing].slice(-3).map(([cmd, err]) => `  - \`${cmd}\`${err ? `: ${err}` : ''}`);
        parts.push(`- Still failing when the session ended:\n${f.join('\n')}`);
    }
    parts.push('Check the current state of these files before assuming anything is finished.');
    return parts.join('\n').slice(0, MAX_NOTE);
}
/** The most recent other session in this project that is worth handing off. */
export function previousSession(db, project, excludeSession, opts) {
    const since = new Date(Date.now() - opts.maxAgeHours * 3_600_000).toISOString();
    return db
        .prepare(`SELECT * FROM sessions
       WHERE project = ? AND session_id <> ? AND last_ts >= ? AND context_tokens >= ? AND transcript_path IS NOT NULL
       ORDER BY last_ts DESC LIMIT 1`)
        .get(project, excludeSession ?? '', since, opts.minTokens);
}
const HEAD_BYTES = 256 * 1024;
const TAIL_BYTES = 2 * 1024 * 1024;
/**
 * The note needs the start of a session (its original goal) and the recent end
 * (latest requests, edits, decisions, failing checks), never the middle. Reading
 * only those keeps session start fast however long the old transcript grew:
 * a 250 MB transcript would otherwise take over a second to read and parse.
 */
export function readTranscriptEnds(path, head = HEAD_BYTES, tail = TAIL_BYTES) {
    const fd = openSync(path, 'r');
    try {
        const size = fstatSync(fd).size;
        const read = (start, length) => {
            const buf = Buffer.alloc(length);
            const n = readSync(fd, buf, 0, length, start);
            return buf.subarray(0, n).toString('utf8');
        };
        if (size <= head + tail)
            return read(0, size);
        const first = read(0, head);
        const last = read(size - tail, tail);
        // Drop the partial line at each cut; JSON lines that are cut in half would not parse anyway.
        return `${first.slice(0, first.lastIndexOf('\n') + 1)}${last.slice(last.indexOf('\n') + 1)}`;
    }
    finally {
        closeSync(fd);
    }
}
export function handoffFor(session) {
    if (!session?.transcript_path)
        return null;
    try {
        return buildHandoff(readTranscriptEnds(session.transcript_path));
    }
    catch {
        return null;
    }
}
