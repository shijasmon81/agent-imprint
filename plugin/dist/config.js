import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { ingrainHome } from './paths.js';
export const DEFAULT_CONFIG = {
    enabled: true,
    askToRemember: true,
    profile: { packs: [], mode: 'pack+learn' },
    saver: {
        enabled: false,
        duplicateReads: 'block',
        dupMinChars: 2_000,
        capReads: true,
        capReadBytes: 100_000,
        capReadLines: 400,
        trimOutputs: true,
        trimOutputChars: 15_000,
        trimKeepChars: 5_000,
        contextWarnTokens: 150_000,
        contextWarnStep: 100_000,
        handoff: 'always',
        handoffMaxAgeHours: 12,
        handoffMinTokens: 10_000,
    },
};
const ENUMS = {
    duplicateReads: ['block', 'warn', 'off'],
    handoff: ['clear', 'always', 'off'],
};
export function configPath() {
    return join(ingrainHome(), 'config.json');
}
export function loadConfig() {
    try {
        const raw = JSON.parse(readFileSync(configPath(), 'utf8'));
        return {
            enabled: raw.enabled ?? true,
            askToRemember: raw.askToRemember ?? DEFAULT_CONFIG.askToRemember,
            saver: { ...DEFAULT_CONFIG.saver, ...(raw.saver ?? {}) },
            profile: { ...DEFAULT_CONFIG.profile, ...(raw.profile ?? {}) },
        };
    }
    catch {
        return structuredClone(DEFAULT_CONFIG);
    }
}
/** Hooks run only when enabled in config and not disabled by INGRAIN_DISABLE=1. */
export function hooksEnabled(cfg) {
    return cfg.enabled && process.env.INGRAIN_DISABLE !== '1';
}
/**
 * Store only what differs from the defaults, so improved defaults in a new
 * version reach existing users instead of being frozen in their config file.
 */
export function saveConfig(cfg) {
    const saver = Object.fromEntries(Object.entries(cfg.saver).filter(([k, v]) => DEFAULT_CONFIG.saver[k] !== v));
    const out = {};
    if (cfg.enabled !== DEFAULT_CONFIG.enabled)
        out.enabled = cfg.enabled;
    if (cfg.askToRemember !== DEFAULT_CONFIG.askToRemember)
        out.askToRemember = cfg.askToRemember;
    if (Object.keys(saver).length)
        out.saver = saver;
    if (cfg.profile.packs.length)
        out.profile = { packs: cfg.profile.packs };
    if (cfg.profile.mode !== DEFAULT_CONFIG.profile.mode)
        out.profile = { ...out.profile, mode: cfg.profile.mode };
    mkdirSync(dirname(configPath()), { recursive: true });
    writeFileSync(configPath(), JSON.stringify(out, null, 2) + '\n');
}
/** Set one saver option from a CLI string, validating against the default's type. */
export function setSaverOption(cfg, key, raw) {
    if (!(key in DEFAULT_CONFIG.saver))
        throw new Error(`unknown option "${key}"`);
    const k = key;
    const def = DEFAULT_CONFIG.saver[k];
    let value;
    if (typeof def === 'boolean') {
        if (!['true', 'false', 'on', 'off'].includes(raw))
            throw new Error(`${key} must be true or false`);
        value = raw === 'true' || raw === 'on';
    }
    else if (typeof def === 'number') {
        value = Number(raw);
        if (!Number.isFinite(value) || value < 0)
            throw new Error(`${key} must be a non-negative number`);
    }
    else {
        if (ENUMS[k] && !ENUMS[k].includes(raw))
            throw new Error(`${key} must be one of: ${ENUMS[k].join(', ')}`);
        value = raw;
    }
    return { ...cfg, saver: { ...cfg.saver, [k]: value } };
}
