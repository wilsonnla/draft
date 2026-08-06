import { describe, it, expect } from 'vitest';
import { parseLeague, parsePicks } from '../src/server/espn/parse.js';
import { parsePlayers, PlayerStore } from '../src/server/espn/players.js';
import type { EspnLeagueResponse, EspnPlayersResponse } from '../src/server/espn/types.js';

/**
 * ESPN's API is undocumented and shifts without warning, so these tests lock in
 * the two behaviours that matter: we read the fields correctly when they are
 * there, and we degrade instead of throwing when they are not.
 */

const LEAGUE: EspnLeagueResponse = {
  id: 1234567,
  seasonId: 2026,
  draftDetail: {
    drafted: false,
    inProgress: true,
    picks: [
      { overallPickNumber: 1, roundId: 1, roundPickNumber: 1, teamId: 5, playerId: 100 },
      { overallPickNumber: 2, roundId: 1, roundPickNumber: 2, teamId: 3, playerId: 200 },
    ],
  },
  teams: [
    { id: 3, abbrev: 'BOOM', name: 'Boom Squad', owners: ['{MEMBER-A}'], logo: 'http://x/y.png' },
    { id: 5, abbrev: 'ZERO', location: 'Zero', nickname: 'Points', owners: ['{MEMBER-B}'] },
  ],
  members: [
    { id: '{MEMBER-A}', displayName: 'Priya' },
    { id: '{MEMBER-B}', firstName: 'Sam', lastName: 'Rivera' },
  ],
  settings: {
    name: 'The League',
    size: 2,
    draftSettings: {
      type: 'SNAKE',
      date: 1_777_000_000_000,
      timePerSelection: 90,
      pickOrder: [5, 3],
    },
    rosterSettings: {
      // 1 QB + 2 RB + 2 WR + 1 TE + 6 bench = 12 drafted rounds; IR is not drafted.
      lineupSlotCounts: { '0': 1, '2': 2, '4': 2, '6': 1, '20': 6, '21': 1 },
    },
  },
};

describe('parseLeague', () => {
  it('reads league settings', () => {
    const league = parseLeague(LEAGUE, 2026);
    expect(league.leagueName).toBe('The League');
    expect(league.season).toBe(2026);
    expect(league.snake).toBe(true);
    expect(league.timePerSelectionSec).toBe(90);
    expect(league.draftInProgress).toBe(true);
    expect(league.draftComplete).toBe(false);
  });

  it('excludes IR from the drafted round count', () => {
    const league = parseLeague(LEAGUE, 2026);
    expect(league.totalRounds).toBe(12);
    expect(league.totalPicks).toBe(24);
  });

  it('resolves manager names from the members list', () => {
    const league = parseLeague(LEAGUE, 2026);
    expect(league.teams.find((t) => t.id === 3)?.owner).toBe('Priya');
    // Falls back to first + last when displayName is absent.
    expect(league.teams.find((t) => t.id === 5)?.owner).toBe('Sam Rivera');
  });

  it('handles both modern and legacy team name shapes', () => {
    const league = parseLeague(LEAGUE, 2026);
    expect(league.teams.find((t) => t.id === 3)?.name).toBe('Boom Squad');
    // Legacy payloads split the name into location + nickname.
    expect(league.teams.find((t) => t.id === 5)?.name).toBe('Zero Points');
  });

  it('uses the league pick order', () => {
    expect(parseLeague(LEAGUE, 2026).draftOrder).toEqual([5, 3]);
  });

  it('treats LINEAR as non-snake', () => {
    const linear = { ...LEAGUE, settings: { ...LEAGUE.settings, draftSettings: { type: 'LINEAR' } } };
    expect(parseLeague(linear, 2026).snake).toBe(false);
  });
});

describe('parseLeague — degraded responses', () => {
  it('survives a completely empty response', () => {
    const league = parseLeague({}, 2026);
    expect(league.teams).toEqual([]);
    expect(league.draftOrder).toEqual([]);
    // A league with no roster settings still needs a grid to draw.
    expect(league.totalRounds).toBe(16);
    expect(league.leagueName).toBe('Fantasy League');
  });

  it('drops teams with no id rather than inventing one', () => {
    const league = parseLeague({ teams: [{ name: 'Ghost' }, { id: 7, name: 'Real' }] }, 2026);
    expect(league.teams).toHaveLength(1);
    expect(league.teams[0]?.id).toBe(7);
  });

  it('falls back to team order when no pick order is set', () => {
    const league = parseLeague(
      { teams: [{ id: 9, name: 'A' }, { id: 4, name: 'B' }], settings: {} },
      2026,
    );
    expect(league.draftOrder).toEqual([9, 4]);
  });

  it('ignores a pick order referencing teams that do not exist', () => {
    const league = parseLeague(
      { teams: [{ id: 1, name: 'A' }], settings: { draftSettings: { pickOrder: [1, 99] } } },
      2026,
    );
    expect(league.draftOrder).toEqual([1]);
  });

  it('synthesises an abbreviation when ESPN omits one', () => {
    const league = parseLeague({ teams: [{ id: 1, name: 'Thundercats' }] }, 2026);
    expect(league.teams[0]?.abbrev).toBe('THUN');
  });

  it('falls back to the team name when the owner is unknown', () => {
    const league = parseLeague({ teams: [{ id: 1, name: 'Orphan', owners: ['{NOBODY}'] }] }, 2026);
    expect(league.teams[0]?.owner).toBe('Orphan');
  });
});

/**
 * Draft order decides which manager each board column belongs to. Getting it
 * wrong is silent — every column is labelled with a real team, just the wrong
 * one — so these lock down where the order comes from and, more importantly,
 * when we refuse to guess.
 */
describe('parseLeague — draft order', () => {
  const TEAMS = [{ id: 1 }, { id: 2 }, { id: 3 }, { id: 4 }];

  /** Round-1 slots in true order 3,1,4,2, plus a snaked round 2. */
  const SLOTS = {
    picks: [
      { overallPickNumber: 1, roundId: 1, roundPickNumber: 1, teamId: 3, playerId: -1 },
      { overallPickNumber: 2, roundId: 1, roundPickNumber: 2, teamId: 1, playerId: -1 },
      { overallPickNumber: 3, roundId: 1, roundPickNumber: 3, teamId: 4, playerId: -1 },
      { overallPickNumber: 4, roundId: 1, roundPickNumber: 4, teamId: 2, playerId: -1 },
      { overallPickNumber: 5, roundId: 2, roundPickNumber: 1, teamId: 2, playerId: -1 },
      { overallPickNumber: 6, roundId: 2, roundPickNumber: 2, teamId: 4, playerId: -1 },
    ],
  };

  it('recovers the order from round-1 slots when pickOrder is empty', () => {
    // ESPN reports an empty pickOrder for a draft it has not scheduled, but
    // the pick slots already carry the real order.
    const league = parseLeague(
      { teams: TEAMS, draftDetail: SLOTS, settings: { draftSettings: { pickOrder: [] } } },
      2026,
    );
    expect(league.draftOrder).toEqual([3, 1, 4, 2]);
  });

  it('reads only round 1, not the reversed round that follows it', () => {
    const league = parseLeague({ teams: TEAMS, draftDetail: SLOTS }, 2026);
    expect(league.draftOrder).toEqual([3, 1, 4, 2]);
  });

  it('orders by slot number rather than response order', () => {
    const shuffled = { picks: [...SLOTS.picks].reverse() };
    const league = parseLeague({ teams: TEAMS, draftDetail: shuffled }, 2026);
    expect(league.draftOrder).toEqual([3, 1, 4, 2]);
  });

  it('prefers a complete stated pickOrder over the slots', () => {
    const league = parseLeague(
      { teams: TEAMS, draftDetail: SLOTS, settings: { draftSettings: { pickOrder: [4, 3, 2, 1] } } },
      2026,
    );
    expect(league.draftOrder).toEqual([4, 3, 2, 1]);
  });

  it('ignores a stated pickOrder that is missing teams', () => {
    // A short order would collapse the grid to fewer columns than there are
    // teams and throw off every snake calculation downstream.
    const league = parseLeague(
      { teams: TEAMS, draftDetail: SLOTS, settings: { draftSettings: { pickOrder: [4, 3] } } },
      2026,
    );
    expect(league.draftOrder).toEqual([3, 1, 4, 2]);
  });

  it('falls back to team id order when round 1 is incomplete', () => {
    const partial = { picks: SLOTS.picks.slice(0, 2) };
    const league = parseLeague({ teams: TEAMS, draftDetail: partial }, 2026);
    expect(league.draftOrder).toEqual([1, 2, 3, 4]);
  });

  it('falls back to team id order when round 1 names a team twice', () => {
    const duplicated = {
      picks: [
        { overallPickNumber: 1, roundId: 1, roundPickNumber: 1, teamId: 3, playerId: -1 },
        { overallPickNumber: 2, roundId: 1, roundPickNumber: 2, teamId: 3, playerId: -1 },
        { overallPickNumber: 3, roundId: 1, roundPickNumber: 3, teamId: 4, playerId: -1 },
        { overallPickNumber: 4, roundId: 1, roundPickNumber: 4, teamId: 2, playerId: -1 },
      ],
    };
    const league = parseLeague({ teams: TEAMS, draftDetail: duplicated }, 2026);
    expect(league.draftOrder).toEqual([1, 2, 3, 4]);
  });

  it('falls back to team id order when a slot names a team the league lacks', () => {
    const foreign = {
      picks: [
        { overallPickNumber: 1, roundId: 1, roundPickNumber: 1, teamId: 3, playerId: -1 },
        { overallPickNumber: 2, roundId: 1, roundPickNumber: 2, teamId: 1, playerId: -1 },
        { overallPickNumber: 3, roundId: 1, roundPickNumber: 3, teamId: 4, playerId: -1 },
        { overallPickNumber: 4, roundId: 1, roundPickNumber: 4, teamId: 99, playerId: -1 },
      ],
    };
    const league = parseLeague({ teams: TEAMS, draftDetail: foreign }, 2026);
    expect(league.draftOrder).toEqual([1, 2, 3, 4]);
  });

  /** The exact shape our league returns, as a regression guard. */
  it('matches the real league: order 6,3,5,1,4,2 from either source', () => {
    const teams = [{ id: 1 }, { id: 2 }, { id: 3 }, { id: 4 }, { id: 5 }, { id: 6 }];
    const realOrder = [6, 3, 5, 1, 4, 2];
    const picks = realOrder.map((teamId, i) => ({
      overallPickNumber: i + 1,
      roundId: 1,
      roundPickNumber: i + 1,
      teamId,
      playerId: -1,
    }));

    const stated = parseLeague(
      { teams, draftDetail: { picks }, settings: { draftSettings: { pickOrder: realOrder } } },
      2026,
    );
    const derived = parseLeague({ teams, draftDetail: { picks } }, 2026);

    expect(stated.draftOrder).toEqual(realOrder);
    expect(derived.draftOrder).toEqual(realOrder);
  });
});

describe('parsePicks', () => {
  const players = new PlayerStore([
    { id: 100, name: 'Star Back', position: 'RB', proTeam: 'SF', rank: 1 },
    { id: 200, name: 'Late Bloomer', position: 'WR', proTeam: 'KC', rank: 40 },
  ]);

  it('resolves players and computes reach/value deltas', () => {
    const picks = parsePicks(LEAGUE, players, 5000, 2);
    expect(picks).toHaveLength(2);

    expect(picks[0]?.player.name).toBe('Star Back');
    // Rank 1 taken at pick 1 is exactly on the money.
    expect(picks[0]?.rankDelta).toBe(0);

    // Rank 40 taken at pick 2 is a 38-slot reach.
    expect(picks[1]?.rankDelta).toBe(38);
    expect(picks[1]?.source).toBe('espn');
    expect(picks[1]?.receivedAt).toBe(5000);
  });

  it('sorts by overall pick number regardless of response order', () => {
    const jumbled: EspnLeagueResponse = {
      draftDetail: {
        picks: [
          { overallPickNumber: 3, teamId: 1, playerId: 100 },
          { overallPickNumber: 1, teamId: 1, playerId: 100 },
          { overallPickNumber: 2, teamId: 1, playerId: 100 },
        ],
      },
    };
    expect(parsePicks(jumbled, players, 0, 2).map((p) => p.overall)).toEqual([1, 2, 3]);
  });

  it('derives round and slot when ESPN omits them', () => {
    const partial: EspnLeagueResponse = {
      draftDetail: { picks: [{ overallPickNumber: 15, teamId: 1, playerId: 100 }] },
    };
    const [pick] = parsePicks(partial, players, 0, 12);
    expect(pick?.round).toBe(2);
    expect(pick?.roundPick).toBe(3);
  });

  it('drops picks missing the fields we key on', () => {
    const broken: EspnLeagueResponse = {
      draftDetail: {
        picks: [
          { teamId: 1, playerId: 100 }, // no overall — cannot dedupe on it
          { overallPickNumber: 2, playerId: 100 }, // no team
          { overallPickNumber: 3, teamId: 1 }, // no player
          { overallPickNumber: 4, teamId: 1, playerId: 100 }, // valid
        ],
      },
    };
    const picks = parsePicks(broken, players, 0, 12);
    expect(picks).toHaveLength(1);
    expect(picks[0]?.overall).toBe(4);
  });

  it('shows a placeholder for a player missing from the cache', () => {
    const unknown: EspnLeagueResponse = {
      draftDetail: { picks: [{ overallPickNumber: 1, teamId: 1, playerId: 999999 }] },
    };
    const [pick] = parsePicks(unknown, players, 0, 12);
    expect(pick?.player.name).toContain('999999');
    expect(pick?.player.position).toBe('UNKNOWN');
    // No rank means no verdict, rather than a fabricated one.
    expect(pick?.rankDelta).toBeNull();
  });

  it('returns nothing for a draft that has not started', () => {
    expect(parsePicks({ draftDetail: { picks: [] } }, players, 0, 12)).toEqual([]);
    expect(parsePicks({}, players, 0, 12)).toEqual([]);
  });

  /**
   * ESPN pre-creates a pick object for every slot in the draft as soon as an
   * order exists, using `playerId: -1` until the pick is actually made. Our
   * real league returned 126 of these for a draft nobody had started.
   */
  it('ignores the empty slots ESPN pre-creates before the draft', () => {
    const unstarted: EspnLeagueResponse = {
      draftDetail: {
        drafted: false,
        inProgress: false,
        picks: [
          { overallPickNumber: 1, roundId: 1, roundPickNumber: 1, teamId: 6, playerId: -1 },
          { overallPickNumber: 2, roundId: 1, roundPickNumber: 2, teamId: 3, playerId: -1 },
          { overallPickNumber: 3, roundId: 1, roundPickNumber: 3, teamId: 5, playerId: -1 },
        ],
      },
    };
    expect(parsePicks(unstarted, players, 0, 6)).toEqual([]);
  });

  it('keeps real picks and drops the slots still waiting, mid-draft', () => {
    const midDraft: EspnLeagueResponse = {
      draftDetail: {
        inProgress: true,
        picks: [
          { overallPickNumber: 1, roundId: 1, roundPickNumber: 1, teamId: 6, playerId: 100 },
          { overallPickNumber: 2, roundId: 1, roundPickNumber: 2, teamId: 3, playerId: 200 },
          { overallPickNumber: 3, roundId: 1, roundPickNumber: 3, teamId: 5, playerId: -1 },
          { overallPickNumber: 4, roundId: 1, roundPickNumber: 4, teamId: 1, playerId: -1 },
        ],
      },
    };
    const picks = parsePicks(midDraft, players, 0, 6);
    expect(picks.map((p) => p.overall)).toEqual([1, 2]);
  });

  it('treats playerId 0 as an empty slot too', () => {
    const zeroed: EspnLeagueResponse = {
      draftDetail: { picks: [{ overallPickNumber: 1, teamId: 1, playerId: 0 }] },
    };
    expect(parsePicks(zeroed, players, 0, 6)).toEqual([]);
  });

  /**
   * The distinction that matters: an empty slot is a pick that has not
   * happened, while an unrecognised player id is a pick that has. Dropping the
   * second would leave a hole in the board mid-draft.
   */
  it('keeps a pick whose player is merely absent from the cache', () => {
    const offCache: EspnLeagueResponse = {
      draftDetail: { picks: [{ overallPickNumber: 1, teamId: 1, playerId: 987654 }] },
    };
    expect(parsePicks(offCache, players, 0, 6)).toHaveLength(1);
  });
});

describe('parsePlayers', () => {
  const RAW: EspnPlayersResponse = {
    players: [
      {
        player: {
          id: 1,
          fullName: 'Ace Runner',
          defaultPositionId: 2,
          proTeamId: 25,
          draftRanksByRankType: { PPR: { rank: 3 } },
        },
      },
      {
        player: {
          id: 2,
          fullName: 'Solid Defense',
          defaultPositionId: 16,
          proTeamId: 33,
          draftRanksByRankType: { STANDARD: { rank: 120 } },
        },
      },
      { player: { id: 3, fullName: 'No Rank Guy', defaultPositionId: 1, proTeamId: 12 } },
      { player: { fullName: 'Missing Id' } },
    ],
  };

  it('maps positions and NFL teams', () => {
    const players = parsePlayers(RAW);
    expect(players[0]).toMatchObject({ position: 'RB', proTeam: 'SF', rank: 3 });
    expect(players[1]).toMatchObject({ position: 'DST', proTeam: 'BAL' });
  });

  it('falls back to another rank type when PPR is absent', () => {
    expect(parsePlayers(RAW)[1]?.rank).toBe(120);
  });

  it('records a missing rank as null rather than zero', () => {
    expect(parsePlayers(RAW)[2]?.rank).toBeNull();
  });

  it('skips entries with no player id', () => {
    expect(parsePlayers(RAW)).toHaveLength(3);
  });
});

describe('PlayerStore', () => {
  const store = new PlayerStore([
    { id: 1, name: 'Justin Jefferson', position: 'WR', proTeam: 'MIN', rank: 2 },
    { id: 2, name: 'Jefferson Smith', position: 'RB', proTeam: 'GB', rank: 88 },
    { id: 3, name: 'Someone Else', position: 'TE', proTeam: 'KC', rank: 40 },
  ]);

  it('searches case-insensitively on partial names', () => {
    expect(store.search('jeff').map((p) => p.id)).toEqual([1, 2]);
  });

  it('ranks better players first so the obvious match leads', () => {
    expect(store.search('jefferson')[0]?.name).toBe('Justin Jefferson');
  });

  it('returns nothing for an empty query', () => {
    expect(store.search('   ')).toEqual([]);
  });

  it('invents a safe placeholder for an unknown id', () => {
    const unknown = store.get(4242);
    expect(unknown.name).toContain('4242');
    expect(unknown.position).toBe('UNKNOWN');
    expect(store.has(4242)).toBe(false);
  });

  it('accepts a player added by hand', () => {
    const local = new PlayerStore([]);
    local.upsert({ id: -1, name: 'Undrafted Rookie', position: 'RB', proTeam: '', rank: null });
    expect(local.get(-1).name).toBe('Undrafted Rookie');
    expect(local.size).toBe(1);
  });
});
