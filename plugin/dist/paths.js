import { homedir } from 'node:os';
import { join } from 'node:path';
/** Where imprint keeps its local data. Override with IMPRINT_HOME. */
export function imprintHome() {
    return process.env.IMPRINT_HOME ?? join(homedir(), '.imprint');
}
export function dbPath() {
    return join(imprintHome(), 'imprint.db');
}
export function claudeHome() {
    return process.env.IMPRINT_CLAUDE_HOME ?? join(homedir(), '.claude');
}
