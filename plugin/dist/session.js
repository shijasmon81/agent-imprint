import { closeSync, openSync, readSync, statSync } from 'node:fs';
const TAIL_BYTES = 512 * 1024;
/** Read the end of a (possibly large) transcript without loading all of it. */
export function readTail(path, bytes = TAIL_BYTES) {
    const size = statSync(path).size;
    const start = Math.max(0, size - bytes);
    const fd = openSync(path, 'r');
    try {
        const buf = Buffer.alloc(size - start);
        readSync(fd, buf, 0, buf.length, start);
        const text = buf.toString('utf8');
        return start > 0 ? text.slice(text.indexOf('\n') + 1) : text; // drop the partial first line
    }
    finally {
        closeSync(fd);
    }
}
/** Tokens the agent sent on its latest request: what every next turn re-reads at minimum. */
export function contextTokens(transcript) {
    const lines = transcript.split('\n');
    for (let i = lines.length - 1; i >= 0; i--) {
        const line = lines[i];
        if (!line.includes('"usage"'))
            continue;
        try {
            const e = JSON.parse(line);
            const u = e.type === 'assistant' && !e.isSidechain ? e.message?.usage : null;
            if (u)
                return (u.input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0);
        }
        catch {
            // partial line
        }
    }
    return null;
}
export function contextTokensFromFile(path) {
    if (!path)
        return null;
    try {
        return contextTokens(readTail(path));
    }
    catch {
        return null;
    }
}
export function touchSession(db, s, ctx) {
    if (!s.session_id)
        return undefined;
    db.prepare(`INSERT INTO sessions (session_id, project, transcript_path, context_tokens, last_ts) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(session_id) DO UPDATE SET
       project = COALESCE(project, excluded.project), -- the folder the session started in; later hooks run wherever the shell moved
       transcript_path = COALESCE(excluded.transcript_path, transcript_path),
       context_tokens = CASE WHEN excluded.context_tokens > 0 THEN excluded.context_tokens ELSE context_tokens END,
       last_ts = excluded.last_ts`).run(s.session_id, s.cwd ?? null, s.transcript_path ?? null, ctx ?? 0, new Date().toISOString());
    return db.prepare(`SELECT * FROM sessions WHERE session_id = ?`).get(s.session_id);
}
