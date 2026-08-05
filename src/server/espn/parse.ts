import type { Pick, Team } from '../../shared/types.js';
import type { EspnLeagueResponse } from './types.js';
import type { PlayerStore } from './players.js';

export interface LeagueInfo {
  leagueName: string;
  season: number;
  teams: Team[];
  /** Team ids in round-1 pick order. */
  draftOrder: number[];
  snake: boolean;
  totalRounds: number;
  totalPicks: number;
  timePerSelectionSec: number | null;
  draftDate: number | null;
  draftInProgress: boolean;
  draftComplete: boolean;
}

/** ESPN lineup slot ids that do not consume a draft pick. */
const NON_DRAFTED_SLOTS = new Set([21 /* IR */]);

function teamName(raw: { name?: string; location?: string; nickname?: string }): string {
  if (raw.name && raw.name.trim()) return raw.name.trim();
  // Older ESPN payloads split the team name across two fields.
  const combined = [raw.location, raw.nickname].filter(Boolean).join(' ').trim();
  return combined || 'Unnamed Team';
}

export function parseLeague(raw: EspnLeagueResponse, season: number): LeagueInfo {
  const settings = raw.settings ?? {};
  const draftSettings = settings.draftSettings ?? {};

  // Member GUID -> display name, so each team can be labelled by the human
  // behind it rather than whatever they named the franchise.
  const memberNames = new Map<string, string>();
  for (const member of raw.members ?? []) {
    if (!member.id) continue;
    const name =
      member.displayName?.trim() ||
      [member.firstName, member.lastName].filter(Boolean).join(' ').trim();
    if (name) memberNames.set(member.id, name);
  }

  const teams: Team[] = (raw.teams ?? [])
    .filter((t): t is typeof t & { id: number } => typeof t.id === 'number')
    .map((t) => {
      const name = teamName(t);
      const ownerId = t.owners?.[0];
      const owner = (ownerId ? memberNames.get(ownerId) : undefined) ?? name;
      return {
        id: t.id,
        name,
        abbrev: t.abbrev?.trim() || name.slice(0, 4).toUpperCase(),
        owner,
        logo: t.logo?.trim() || null,
      };
    });

  // Prefer ESPN's stated pick order; fall back to team id order so a league
  // that has not set its order yet still renders a sensible grid.
  const pickOrder = (draftSettings.pickOrder ?? []).filter((id) =>
    teams.some((t) => t.id === id),
  );
  const draftOrder = pickOrder.length > 0 ? pickOrder : teams.map((t) => t.id);

  const slotCounts = settings.rosterSettings?.lineupSlotCounts ?? {};
  let totalRounds = 0;
  for (const [slotId, count] of Object.entries(slotCounts)) {
    if (NON_DRAFTED_SLOTS.has(Number(slotId))) continue;
    totalRounds += count;
  }
  // A league with no roster settings still needs a grid to draw.
  if (totalRounds <= 0) totalRounds = 16;

  return {
    leagueName: settings.name?.trim() || 'Fantasy League',
    season: raw.seasonId ?? season,
    teams,
    draftOrder,
    snake: (draftSettings.type ?? 'SNAKE').toUpperCase() !== 'LINEAR',
    totalRounds,
    totalPicks: totalRounds * Math.max(draftOrder.length, 1),
    timePerSelectionSec: draftSettings.timePerSelection ?? null,
    draftDate: draftSettings.date ?? null,
    draftInProgress: raw.draftDetail?.inProgress ?? false,
    draftComplete: raw.draftDetail?.drafted ?? false,
  };
}

/**
 * Converts raw ESPN picks into our `Pick` shape, sorted by overall pick number.
 *
 * Picks missing an overall number are dropped rather than guessed at: overall
 * pick number is the identity we dedupe on, so a fabricated one would risk the
 * same pick being announced twice on the board.
 */
export function parsePicks(
  raw: EspnLeagueResponse,
  players: PlayerStore,
  receivedAt: number,
  teamCount: number,
): Pick[] {
  const rawPicks = raw.draftDetail?.picks ?? [];
  const picks: Pick[] = [];

  for (const rp of rawPicks) {
    if (typeof rp.overallPickNumber !== 'number' || rp.overallPickNumber <= 0) continue;
    if (typeof rp.teamId !== 'number' || typeof rp.playerId !== 'number') continue;

    const player = players.get(rp.playerId);
    const overall = rp.overallPickNumber;

    // Derive round/slot when ESPN omits them, which happens on some
    // mid-draft responses.
    const round =
      rp.roundId ?? (teamCount > 0 ? Math.floor((overall - 1) / teamCount) + 1 : 1);
    const roundPick =
      rp.roundPickNumber ?? (teamCount > 0 ? ((overall - 1) % teamCount) + 1 : overall);

    picks.push({
      overall,
      round,
      roundPick,
      teamId: rp.teamId,
      player,
      source: 'espn',
      receivedAt,
      rankDelta: player.rank === null ? null : player.rank - overall,
    });
  }

  picks.sort((a, b) => a.overall - b.overall);
  return picks;
}
