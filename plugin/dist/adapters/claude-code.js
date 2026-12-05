import { readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { correctionSentence, instructionSentence } from '../detect.js';
import { claudeHome } from '../paths.js';
export const SOURCE = 'claude-code';
const REJECTION_MARKER = "The user doesn't want to proceed with this tool use";
/** All Claude Code session transcripts on this machine. */
export function listTranscripts(dir = join(claudeHome(), 'projects')) {
    const out = [];
    let projects;
    try {
        projects = readdirSync(dir);
    }
    catch {
        return out;
    }
    for (const p of projects) {
        const pdir = join(dir, p);
        try {
            if (!statSync(pdir).isDirectory())
                continue;
            for (const f of readdirSync(pdir))
                if (f.endsWith('.jsonl'))
                    out.push(join(pdir, f));
        }
        catch {
            // unreadable directory: skip
        }
    }
    return out;
}
export function describeToolUse(tu) {
    if (!tu)
        return 'unknown tool';
    if (tu.name === 'Bash' && typeof tu.input.command === 'string')
        return `Bash: ${tu.input.command}`;
    const target = tu.input.file_path ?? tu.input.path ?? tu.input.url;
    return typeof target === 'string' ? `${tu.name}: ${target}` : tu.name;
}
/** Extract behavioral signals from one Claude Code JSONL transcript. */
export function parseTranscript(content) {
    const signals = [];
    const toolUses = new Map();
    let lastAssistantText = '';
    let sawAssistant = false;
    for (const line of content.split('\n')) {
        if (!line.trim())
            continue;
        let e;
        try {
            e = JSON.parse(line);
        }
        catch {
            continue; // partially written line
        }
        if (e.isSidechain || e.isMeta)
            continue; // subagent traffic / injected meta messages
        if (e.type === 'assistant' && Array.isArray(e.message?.content)) {
            sawAssistant = true;
            for (const b of e.message.content) {
                if (b.type === 'text' && b.text)
                    lastAssistantText = b.text;
                if (b.type === 'tool_use')
                    toolUses.set(b.id, { name: b.name, input: b.input ?? {} });
            }
            continue;
        }
        if (e.type !== 'user')
            continue;
        const base = {
            source: SOURCE,
            sessionId: e.sessionId ?? '',
            project: e.cwd ?? null,
            timestamp: e.timestamp ?? '',
        };
        const c = e.message?.content;
        const text = typeof c === 'string'
            ? c
            : Array.isArray(c)
                ? c.filter((b) => b.type === 'text').map((b) => b.text).join('\n')
                : '';
        // A correction only makes sense after the agent has done something.
        const correction = text && sawAssistant ? correctionSentence(text) : null;
        if (correction) {
            signals.push({
                ...base,
                externalId: e.uuid,
                kind: 'correction',
                text: correction,
                context: lastAssistantText.slice(0, 500),
            });
        }
        else {
            const instruction = text ? instructionSentence(text) : null;
            if (instruction) {
                signals.push({ ...base, externalId: `${e.uuid}:instruction`, kind: 'instruction', text: instruction });
            }
        }
        if (Array.isArray(c)) {
            for (const b of c) {
                if (b.type !== 'tool_result' || !b.is_error)
                    continue;
                const body = typeof b.content === 'string' ? b.content : JSON.stringify(b.content ?? '');
                if (!body.includes(REJECTION_MARKER))
                    continue;
                const tu = toolUses.get(b.tool_use_id);
                signals.push({
                    ...base,
                    externalId: `${e.uuid}:${b.tool_use_id}`,
                    kind: 'rejection',
                    text: describeToolUse(tu),
                    context: JSON.stringify(tu?.input ?? null).slice(0, 500),
                });
            }
        }
        const r = e.toolUseResult;
        if (r && typeof r === 'object' && r.userModified === true && typeof r.filePath === 'string') {
            signals.push({
                ...base,
                externalId: `${e.uuid}:modified`,
                kind: 'user_modified_edit',
                text: r.filePath,
            });
        }
    }
    return signals;
}
