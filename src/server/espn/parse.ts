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

/**
 * True when a raw pick is an empty slot rather than a selection that happened.
 *
 * Once a draft order exists, ESPN pre-creates a pick object for every slot in
 * the draft — 6 teams x 21 rounds = 126 of them — and fills in `playerId` as
 * each pick is actually made. Until then the slot carries `playerId: -1`.
 * Treating those as real picks would open the board with a full grid of
 * "Unknown player" rows before anyone has drafted anybody.
 */
function isEmptySlot(playerId: number): boolean {
  return playerId <= 0;
}

/**
 * Reconstructs round-1 pick order from the pre-created pick slots.
 *
 * Returns null unless the slots name every team exactly once, since a partial
 * or duplicated round 1 would produce a draft order that quietly mislabels
 * board columns — worse than admitting we do not know and falling back.
 */
function orderFromRoundOneSlots(
  raw: EspnLeagueResponse,
  teams: readonly Team[],
): number[] | null {
  const slots = (raw.draftDetail?.picks ?? [])
    .filter((p) => p.roundId === 1 && typeof p.roundPickNumber === 'number')
    .sort((a, b) => (a.roundPickNumber ?? 0) - (b.roundPickNumber ?? 0));

  const order: number[] = [];
  const seen = new Set<number>();
  for (const slot of slots) {
    if (typeof slot.teamId !== 'number') return null;
    if (seen.has(slot.teamId)) return null;
    if (!teams.some((t) => t.id === slot.teamId)) return null;
    seen.add(slot.teamId);
    order.push(slot.teamId);
  }

  return order.length === teams.length && teams.length > 0 ? order : null;
}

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

  // Draft order decides which team each board column belongs to, so a wrong
  // answer here is both catastrophic and hard to spot — every column would be
  // labelled with the wrong manager, plausibly enough that nobody notices.
  // Three sources, most to least trustworthy:
  //   1. ESPN's stated pick order, but only if it names every team exactly
  //      once. A partial order would collapse the grid to fewer columns than
  //      there are teams and throw off all the snake math downstream.
  //   2. The round-1 pick slots, which carry the real order even when
  //      `pickOrder` comes back empty (as it does for an unscheduled draft).
  //   3. Team id order — not the real order, but a grid that draws.
  const statedOrder = (draftSettings.pickOrder ?? []).filter((id) =>
    teams.some((t) => t.id === id),
  );
  const statedIsComplete =
    teams.length > 0 &&
    statedOrder.length === teams.length &&
    new Set(statedOrder).size === teams.length;

  const draftOrder = statedIsComplete
    ? statedOrder
    : (orderFromRoundOneSlots(raw, teams) ?? teams.map((t) => t.id));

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
 *
 * Empty slots are dropped too (see `isEmptySlot`). A pick whose player is
 * merely absent from the local cache is kept: that pick genuinely happened, and
 * showing it with a placeholder name beats dropping it off the board entirely.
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
    if (isEmptySlot(rp.playerId)) continue;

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
