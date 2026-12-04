import { homedir } from 'node:os';
import { join } from 'node:path';

/** Where imprint keeps its local data. Override with IMPRINT_HOME. */
export function imprintHome(): string {
  return process.env.IMPRINT_HOME ?? join(homedir(), '.imprint');
}

export function dbPath(): string {
  return join(imprintHome(), 'imprint.db');
}

export function claudeHome(): string {
  return process.env.IMPRINT_CLAUDE_HOME ?? join(homedir(), '.claude');
}
