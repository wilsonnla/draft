import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import type { Player } from '../../shared/types.js';
import type { EspnPlayersResponse } from './types.js';
import { positionFromId, proTeamFromId } from './maps.js';

/**
 * Overridable so a mock rehearsal can keep its own throwaway cache. Without
 * that, pointing `cache:players` at the mock overwrites the real cache with
 * synthetic players — and you would not find out until draft night, when every
 * pick on the board renders as a bare numeric id.
 */
export const PLAYER_CACHE_PATH = resolve(
  process.cwd(),
  process.env.PLAYER_CACHE_PATH ?? 'data/players.json',
);

export function parsePlayers(raw: EspnPlayersResponse): Player[] {
  const entries = raw.players ?? [];
  const players: Player[] = [];

  for (const entry of entries) {
    const p = entry.player;
    if (!p || p.id === undefined) continue;

    // ESPN exposes several rank types (STANDARD, PPR, ...). PPR is the most
    // commonly used; fall back to whichever is present so an unusual league
    // setting still gets reach/value math instead of silently losing it.
    const ranks = p.draftRanksByRankType ?? {};
    const rankEntry = ranks['PPR'] ?? ranks['STANDARD'] ?? Object.values(ranks)[0];
    const rank = rankEntry?.rank;

    players.push({
      id: p.id,
      name: p.fullName ?? `Player ${p.id}`,
      position: positionFromId(p.defaultPositionId),
      proTeam: proTeamFromId(p.proTeamId),
      rank: typeof rank === 'number' && rank > 0 ? rank : null,
    });
  }

  return players;
}

/**
 * Player id -> metadata, with a graceful answer for ids we have never seen.
 *
 * Unknown ids are a real scenario, not a theoretical one: a player added to
 * ESPN's database after we built the cache will come back from a live draft as
 * a bare number. Showing "Player 4362628" on the board is bad, but it is far
 * better than a crash mid-draft, and the admin view can rename it by hand.
 */
export class PlayerStore {
  private readonly byId = new Map<number, Player>();

  constructor(players: Player[] = []) {
    for (const player of players) this.byId.set(player.id, player);
  }

  get size(): number {
    return this.byId.size;
  }

  get(id: number): Player {
    const found = this.byId.get(id);
    if (found) return found;
    return {
      id,
      name: `Unknown player (${id})`,
      position: 'UNKNOWN',
      proTeam: '',
      rank: null,
    };
  }

  has(id: number): boolean {
    return this.byId.has(id);
  }

  /** Case-insensitive name search, used by the admin manual-entry box. */
  search(query: string, limit = 10): Player[] {
    const needle = query.trim().toLowerCase();
    if (!needle) return [];

    const matches: Player[] = [];
    for (const player of this.byId.values()) {
      if (player.name.toLowerCase().includes(needle)) matches.push(player);
    }

    // Best-ranked first so typing "jef" surfaces the startable Jefferson.
    matches.sort((a, b) => (a.rank ?? 9999) - (b.rank ?? 9999));
    return matches.slice(0, limit);
  }

  /** Adds a player the cache did not know about (manual entry escape hatch). */
  upsert(player: Player): void {
    this.byId.set(player.id, player);
  }

  all(): Player[] {
    return [...this.byId.values()];
  }
}

export async function savePlayerCache(
  players: Player[],
  path = PLAYER_CACHE_PATH,
): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, JSON.stringify(players, null, 2), 'utf8');
}

/**
 * Loads the cache, returning an empty store if it is missing.
 *
 * Deliberately non-fatal: a missing cache degrades player names, it does not
 * stop the draft board from running.
 */
export async function loadPlayerCache(path = PLAYER_CACHE_PATH): Promise<PlayerStore> {
  try {
    const raw = await readFile(path, 'utf8');
    const parsed = JSON.parse(raw) as Player[];
    if (!Array.isArray(parsed)) throw new Error('cache is not an array');
    return new PlayerStore(parsed);
  } catch {
    return new PlayerStore([]);
  }
}
