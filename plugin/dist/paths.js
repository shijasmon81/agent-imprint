import { existsSync, renameSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
let migrated = false;
/** Names wont had before release, newest first: the data folder and its database file. */
const LEGACY = [
    { dir: '.ingrain', db: 'ingrain.db' },
    { dir: '.imprint', db: 'imprint.db' },
];
/** Where wont keeps its local data. Override with WONT_HOME. */
export function wontHome() {
    if (process.env.WONT_HOME)
        return process.env.WONT_HOME;
    const home = join(homedir(), '.wont');
    if (!migrated) {
        migrated = true;
        for (const l of LEGACY)
            if (migrateLegacyHome(join(homedir(), l.dir), home, l.db))
                break;
    }
    return home;
}
/**
 * wont was called imprint, then ingrain, before it was released. Move the
 * newest old data folder (rules, token history, settings) to the new name
 * once, so nothing learned is lost. Never overwrites: does nothing if the new
 * folder already exists.
 */
export function migrateLegacyHome(legacy, home, legacyDb = 'imprint.db') {
    if (existsSync(home) || !existsSync(legacy))
        return false;
    try {
        // Rename the database inside the old folder first, then the folder in one
        // atomic step: a second process starting at the same moment either sees no
        // new folder yet or a complete one, never a folder without its database.
        for (const suffix of ['', '-wal', '-shm']) {
            const old = join(legacy, `${legacyDb}${suffix}`);
            if (existsSync(old))
                renameSync(old, join(legacy, `wont.db${suffix}`));
        }
        renameSync(legacy, home);
        return true;
    }
    catch {
        return false; // a failed move leaves the old folder in place; wont starts fresh
    }
}
export function dbPath() {
    return join(wontHome(), 'wont.db');
}
export function claudeHome() {
    return process.env.WONT_CLAUDE_HOME ?? join(homedir(), '.claude');
}
/** Codex's home folder (its hooks.json lives here). Codex honours CODEX_HOME too. */
export function codexHome() {
    return process.env.CODEX_HOME ?? join(homedir(), '.codex');
}
