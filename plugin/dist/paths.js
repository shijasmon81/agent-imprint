import { existsSync, renameSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
let migrated = false;
/** Where ingrain keeps its local data. Override with INGRAIN_HOME. */
export function ingrainHome() {
    if (process.env.INGRAIN_HOME)
        return process.env.INGRAIN_HOME;
    const home = join(homedir(), '.ingrain');
    if (!migrated) {
        migrated = true;
        migrateLegacyHome(join(homedir(), '.imprint'), home);
    }
    return home;
}
/**
 * ingrain was called imprint before it was released. Move that data folder
 * (rules, token history, settings) to the new name once, so nothing learned
 * is lost. Never overwrites: does nothing if the new folder already exists.
 */
export function migrateLegacyHome(legacy, home) {
    if (existsSync(home) || !existsSync(legacy))
        return false;
    try {
        // Rename the database inside the old folder first, then the folder in one
        // atomic step: a second process starting at the same moment either sees no
        // new folder yet or a complete one, never a folder without its database.
        for (const suffix of ['', '-wal', '-shm']) {
            const old = join(legacy, `imprint.db${suffix}`);
            if (existsSync(old))
                renameSync(old, join(legacy, `ingrain.db${suffix}`));
        }
        renameSync(legacy, home);
        return true;
    }
    catch {
        return false; // a failed move leaves the old folder in place; ingrain starts fresh
    }
}
export function dbPath() {
    return join(ingrainHome(), 'ingrain.db');
}
export function claudeHome() {
    return process.env.INGRAIN_CLAUDE_HOME ?? join(homedir(), '.claude');
}
/** Codex's home folder (its hooks.json lives here). Codex honours CODEX_HOME too. */
export function codexHome() {
    return process.env.CODEX_HOME ?? join(homedir(), '.codex');
}
