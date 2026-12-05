import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { ingrainHome } from './paths.ts';

export interface SaverConfig {
  enabled: boolean;
  /** Re-reading a file that hasn't changed since this session read it. */
  duplicateReads: 'block' | 'warn' | 'off';
  /** Files smaller than this (chars) are never worth blocking. */
  dupMinChars: number;
  /** Cap whole-file reads of big files to the first N lines. */
  capReads: boolean;
  capReadBytes: number;
  capReadLines: number;
  /** Trim huge shell output after it runs; full output is saved to a file. */
  trimOutputs: boolean;
  trimOutputChars: number;
  trimKeepChars: number;
  /** Tell the developer when a session's context gets expensive. */
  contextWarnTokens: number;
  contextWarnStep: number;
  /** Carry a handoff note into the next session: after /clear, at every start, or never. */
  handoff: 'clear' | 'always' | 'off';
  handoffMaxAgeHours: number;
  handoffMinTokens: number;
}

export interface ProfileConfig {
  /** Role packs the developer chose, e.g. ['software-engineer']. */
  packs: string[];
  /** pack = only pack standards, pack+learn = both, learn = only learned rules. */
  mode: 'pack' | 'pack+learn' | 'learn';
}

export interface Config {
  /** Master switch: when false every hook does nothing (settings stay untouched). */
  enabled: boolean;
  saver: SaverConfig;
  profile: ProfileConfig;
  /**
   * Let the agent offer things once per session: to remember a message that sounds like a
   * lasting preference, and to turn on a role whose work the message clearly describes.
   */
  askToRemember: boolean;
}

export const DEFAULT_CONFIG: Config = {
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

const ENUMS: Partial<Record<keyof SaverConfig, readonly string[]>> = {
  duplicateReads: ['block', 'warn', 'off'],
  handoff: ['clear', 'always', 'off'],
};

export function configPath(): string {
  return join(ingrainHome(), 'config.json');
}

export function loadConfig(): Config {
  try {
    const raw = JSON.parse(readFileSync(configPath(), 'utf8')) as Partial<Config>;
    return {
      enabled: raw.enabled ?? true,
      askToRemember: raw.askToRemember ?? DEFAULT_CONFIG.askToRemember,
      saver: { ...DEFAULT_CONFIG.saver, ...(raw.saver ?? {}) },
      profile: { ...DEFAULT_CONFIG.profile, ...(raw.profile ?? {}) },
    };
  } catch {
    return structuredClone(DEFAULT_CONFIG);
  }
}

/** Hooks run only when enabled in config and not disabled by INGRAIN_DISABLE=1. */
export function hooksEnabled(cfg: Config): boolean {
  return cfg.enabled && process.env.INGRAIN_DISABLE !== '1';
}

/**
 * Store only what differs from the defaults, so improved defaults in a new
 * version reach existing users instead of being frozen in their config file.
 */
export function saveConfig(cfg: Config): void {
  const saver = Object.fromEntries(
    Object.entries(cfg.saver).filter(([k, v]) => DEFAULT_CONFIG.saver[k as keyof SaverConfig] !== v),
  );
  const out: Record<string, unknown> = {};
  if (cfg.enabled !== DEFAULT_CONFIG.enabled) out.enabled = cfg.enabled;
  if (cfg.askToRemember !== DEFAULT_CONFIG.askToRemember) out.askToRemember = cfg.askToRemember;
  if (Object.keys(saver).length) out.saver = saver;
  if (cfg.profile.packs.length) out.profile = { packs: cfg.profile.packs };
  if (cfg.profile.mode !== DEFAULT_CONFIG.profile.mode) out.profile = { ...(out.profile as object), mode: cfg.profile.mode };
  mkdirSync(dirname(configPath()), { recursive: true });
  writeFileSync(configPath(), JSON.stringify(out, null, 2) + '\n');
}

/** Set one saver option from a CLI string, validating against the default's type. */
export function setSaverOption(cfg: Config, key: string, raw: string): Config {
  if (!(key in DEFAULT_CONFIG.saver)) throw new Error(`unknown option "${key}"`);
  const k = key as keyof SaverConfig;
  const def = DEFAULT_CONFIG.saver[k];
  let value: unknown;
  if (typeof def === 'boolean') {
    if (!['true', 'false', 'on', 'off'].includes(raw)) throw new Error(`${key} must be true or false`);
    value = raw === 'true' || raw === 'on';
  } else if (typeof def === 'number') {
    value = Number(raw);
    if (!Number.isFinite(value) || (value as number) < 0) throw new Error(`${key} must be a non-negative number`);
  } else {
    if (ENUMS[k] && !ENUMS[k]!.includes(raw)) throw new Error(`${key} must be one of: ${ENUMS[k]!.join(', ')}`);
    value = raw;
  }
  return { ...cfg, saver: { ...cfg.saver, [k]: value } };
}
