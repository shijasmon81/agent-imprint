import { readFileSync } from 'node:fs';
/**
 * Handoff notes let a developer /clear an expensive session without losing
 * the thread: the next session starts with a ~1k-token summary instead of
 * re-reading 100k+ tokens of history. Built locally from the transcript, so
 * it is free and needs no LLM.
 */
const MAX_NOTE = 3_000;
const EDIT_TOOLS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit']);
function clip(s, n) {
    const t = s.replace(/\s+/g, ' ').trim();
    return t.length > n ? `${t.slice(0, n - 1)}…` : t;
}
function isRealPrompt(c) {
    return typeof c === 'string' && !!c.trim() && !c.trimStart().startsWith('<');
}
export function buildHandoff(transcript) {
    const prompts = [];
    const files = [];
    let lastAgentText = '';
    let branch = '';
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
        }
        else if (e.type === 'assistant' && Array.isArray(e.message?.content)) {
            for (const b of e.message.content) {
                if (b.type === 'text' && b.text?.trim())
                    lastAgentText = b.text;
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
        'Handoff from your previous session in this project (written by imprint, so you can continue without the old context):',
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
export function handoffFor(session) {
    if (!session?.transcript_path)
        return null;
    try {
        return buildHandoff(readFileSync(session.transcript_path, 'utf8'));
    }
    catch {
        return null;
    }
}
