import 'dotenv/config';

export interface AppConfig {
  leagueId: string;
  season: number;
  swid: string;
  espnS2: string;
  passcode: string;
  port: number;
  pollIntervalMs: number;
}

function required(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(
      `Missing required env var ${name}. Copy .env.example to .env and fill it in.`,
    );
  }
  return value;
}

function optionalNumber(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) {
    throw new Error(`Env var ${name} must be a number, got "${raw}".`);
  }
  return parsed;
}

export function loadConfig(): AppConfig {
  const passcode = required('PARTY_PASSCODE');
  if (passcode === 'changeme') {
    // Not a hard failure — but this app gets deployed to a public URL, so a
    // default passcode is worth shouting about.
    console.warn(
      '[config] PARTY_PASSCODE is still "changeme". Set a real one before sharing the link.',
    );
  }

  return {
    leagueId: required('LEAGUE_ID'),
    season: optionalNumber('SEASON', new Date().getFullYear()),
    // Cookies are optional: a public league needs no auth at all.
    swid: process.env.ESPN_SWID ?? '',
    espnS2: process.env.ESPN_S2 ?? '',
    passcode,
    port: optionalNumber('PORT', 3000),
    pollIntervalMs: optionalNumber('POLL_INTERVAL_MS', 3000),
  };
}
