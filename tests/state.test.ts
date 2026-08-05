import { describe, it, expect } from 'vitest';
import { DraftState } from '../src/server/draft/state.js';
import type { LeagueInfo } from '../src/server/espn/parse.js';
import type { Pick, Player, Position } from '../src/shared/types.js';

const TEAM_COUNT = 12;

function league(overrides: Partial<LeagueInfo> = {}): LeagueInfo {
  const teams = Array.from({ length: TEAM_COUNT }, (_, i) => ({
    id: i + 1,
    name: `Team ${i + 1}`,
    abbrev: `T${i + 1}`,
    owner: `Manager ${i + 1}`,
    logo: null,
  }));

  return {
    leagueName: 'Test League',
    season: 2026,
    teams,
    draftOrder: teams.map((t) => t.id),
    snake: true,
    totalRounds: 16,
    totalPicks: 16 * TEAM_COUNT,
    timePerSelectionSec: 90,
    draftDate: null,
    draftInProgress: false,
    draftComplete: false,
    ...overrides,
  };
}

function player(id: number, position: Position = 'RB', rank: number | null = id): Player {
  return { id, name: `Player ${id}`, position, proTeam: 'SF', rank };
}

function pick(overall: number, position: Position = 'RB', rank: number | null = overall): Pick {
  return {
    overall,
    round: Math.floor((overall - 1) / TEAM_COUNT) + 1,
    roundPick: ((overall - 1) % TEAM_COUNT) + 1,
    teamId: 1,
    player: player(overall, position, rank),
    source: 'espn',
    receivedAt: 0,
    rankDelta: rank === null ? null : rank - overall,
  };
}

function picksUpTo(n: number, position: Position = 'RB'): Pick[] {
  return Array.from({ length: n }, (_, i) => pick(i + 1, position));
}

describe('applyPicks deduplication', () => {
  it('reports every pick as new the first time', () => {
    const state = new DraftState(league());
    expect(state.applyPicks(picksUpTo(3), 1000)).toHaveLength(3);
  });

  it('reports nothing new when the same list is polled again', () => {
    const state = new DraftState(league());
    state.applyPicks(picksUpTo(3), 1000);

    // This is the bug that would spam the board every 3 seconds.
    expect(state.applyPicks(picksUpTo(3), 2000)).toHaveLength(0);
  });

  it('reports exactly the one pick that was added', () => {
    const state = new DraftState(league());
    state.applyPicks(picksUpTo(3), 1000);

    const fresh = state.applyPicks(picksUpTo(4), 2000);
    expect(fresh).toHaveLength(1);
    expect(fresh[0]?.overall).toBe(4);
  });

  it('returns new picks in draft order even if ESPN sends them jumbled', () => {
    const state = new DraftState(league());
    const fresh = state.applyPicks([pick(3), pick(1), pick(2)], 1000);
    expect(fresh.map((p) => p.overall)).toEqual([1, 2, 3]);
  });

  it('keeps the original pick when a duplicate arrives with different data', () => {
    const state = new DraftState(league());
    state.applyPicks([pick(1)], 1000);

    const conflicting: Pick = { ...pick(1), player: player(999, 'WR', 5) };
    expect(state.applyPicks([conflicting], 2000)).toHaveLength(0);
    expect(state.snapshot().picks[0]?.player.id).toBe(1);
  });
});

describe('on the clock', () => {
  it('starts with the first team in the draft order', () => {
    const snapshot = new DraftState(league()).snapshot();
    expect(snapshot.onTheClock?.teamId).toBe(1);
    expect(snapshot.onTheClock?.overall).toBe(1);
  });

  it('advances as picks land', () => {
    const state = new DraftState(league());
    state.applyPicks(picksUpTo(3), 1000);

    const onTheClock = state.snapshot().onTheClock;
    expect(onTheClock?.overall).toBe(4);
    expect(onTheClock?.teamId).toBe(4);
    expect(onTheClock?.onDeck).toEqual([5, 6]);
  });

  it('turns the snake at the end of round 1', () => {
    const state = new DraftState(league());
    state.applyPicks(picksUpTo(12), 1000);

    const onTheClock = state.snapshot().onTheClock;
    expect(onTheClock?.round).toBe(2);
    expect(onTheClock?.teamId).toBe(12);
    expect(onTheClock?.onDeck).toEqual([11, 10]);
  });

  it('is null once the draft is complete', () => {
    const state = new DraftState(league({ totalRounds: 1, totalPicks: TEAM_COUNT }));
    state.applyPicks(picksUpTo(TEAM_COUNT), 1000);

    const snapshot = state.snapshot();
    expect(snapshot.status).toBe('complete');
    expect(snapshot.onTheClock).toBeNull();
  });
});

describe('draft status', () => {
  it('is pre-draft with no picks', () => {
    expect(new DraftState(league()).snapshot().status).toBe('pre');
  });

  it('is live once ESPN says the draft is in progress, even with no picks', () => {
    const state = new DraftState(league({ draftInProgress: true }));
    expect(state.snapshot().status).toBe('live');
  });

  it('is live mid-draft', () => {
    const state = new DraftState(league());
    state.applyPicks(picksUpTo(5), 1000);
    expect(state.snapshot().status).toBe('live');
  });
});

describe('scarcity and run alerts', () => {
  it('counts picks by position', () => {
    const state = new DraftState(league());
    state.applyPicks([pick(1, 'RB'), pick(2, 'RB'), pick(3, 'WR')], 1000);

    const scarcity = state.snapshot().scarcity;
    expect(scarcity.find((s) => s.position === 'RB')?.taken).toBe(2);
    expect(scarcity.find((s) => s.position === 'WR')?.taken).toBe(1);
    expect(scarcity.find((s) => s.position === 'QB')?.taken).toBe(0);
  });

  it('stays quiet early, before a window of picks exists', () => {
    const state = new DraftState(league());
    state.applyPicks(picksUpTo(4, 'RB'), 1000);
    expect(state.snapshot().runAlert).toBeNull();
  });

  it('calls a run when one position dominates the recent window', () => {
    const state = new DraftState(league());
    state.applyPicks(
      [
        pick(1, 'WR'),
        pick(2, 'WR'),
        pick(3, 'WR'),
        pick(4, 'WR'),
        pick(5, 'RB'),
        pick(6, 'RB'),
        pick(7, 'RB'),
        pick(8, 'RB'),
      ],
      1000,
    );
    expect(state.snapshot().runAlert).toBe('4 RBs gone in the last 8 picks');
  });

  it('says "defenses" rather than "DSTs"', () => {
    const state = new DraftState(league());
    state.applyPicks(
      [
        pick(1, 'QB'),
        pick(2, 'QB'),
        pick(3, 'QB'),
        pick(4, 'DST'),
        pick(5, 'DST'),
        pick(6, 'DST'),
        pick(7, 'DST'),
        pick(8, 'DST'),
      ],
      1000,
    );
    expect(state.snapshot().runAlert).toBe('5 defenses gone in the last 8 picks');
  });

  it('reports the most pronounced run when two positions both qualify', () => {
    const state = new DraftState(league());
    state.applyPicks(
      [
        pick(1, 'WR'),
        pick(2, 'WR'),
        pick(3, 'WR'),
        pick(4, 'WR'),
        pick(5, 'RB'),
        pick(6, 'RB'),
        pick(7, 'RB'),
        pick(8, 'RB'),
        pick(9, 'RB'),
      ],
      1000,
    );
    // Window is the last 8: 3 WR + 5 RB. RB is the bigger run.
    expect(state.snapshot().runAlert).toBe('5 RBs gone in the last 8 picks');
  });

  it('stays quiet when picks are spread across positions', () => {
    const state = new DraftState(league());
    state.applyPicks(
      [
        pick(1, 'RB'),
        pick(2, 'WR'),
        pick(3, 'RB'),
        pick(4, 'TE'),
        pick(5, 'WR'),
        pick(6, 'QB'),
        pick(7, 'RB'),
        pick(8, 'WR'),
      ],
      1000,
    );
    expect(state.snapshot().runAlert).toBeNull();
  });
});

describe('manual entry', () => {
  it('appends at the next overall pick and marks the source', () => {
    const state = new DraftState(league());
    state.applyPicks(picksUpTo(3), 1000);

    const manual = state.addManualPick(4, player(500, 'WR', 20), 2000);
    expect(manual.overall).toBe(4);
    expect(manual.round).toBe(1);
    expect(manual.source).toBe('manual');
    // Rank 20 taken at pick 4 is a 16-slot reach.
    expect(manual.rankDelta).toBe(16);
  });

  it('flows into the same snapshot as ESPN picks', () => {
    const state = new DraftState(league());
    state.applyPicks(picksUpTo(3), 1000);
    state.addManualPick(4, player(500, 'WR', 20), 2000);

    const snapshot = state.snapshot();
    expect(snapshot.picks).toHaveLength(4);
    expect(snapshot.onTheClock?.overall).toBe(5);
  });

  it('works from a cold start with no ESPN picks at all', () => {
    const state = new DraftState(league());
    expect(state.addManualPick(1, player(10), 1000).overall).toBe(1);
    expect(state.addManualPick(2, player(11), 2000).overall).toBe(2);
  });

  it('undoes the most recent pick', () => {
    const state = new DraftState(league());
    state.applyPicks(picksUpTo(3), 1000);

    expect(state.undoLastPick()?.overall).toBe(3);
    expect(state.snapshot().picks).toHaveLength(2);
    expect(state.snapshot().onTheClock?.overall).toBe(3);
  });

  it('undo on an empty draft is a no-op', () => {
    expect(new DraftState(league()).undoLastPick()).toBeNull();
  });

  it('re-accepts an ESPN pick after that pick was undone', () => {
    const state = new DraftState(league());
    state.applyPicks(picksUpTo(3), 1000);
    state.undoLastPick();

    expect(state.applyPicks(picksUpTo(3), 3000)).toHaveLength(1);
  });
});

describe('feed health', () => {
  it('is connected and fresh after a successful poll', () => {
    const state = new DraftState(league());
    state.recordPollSuccess(1000);

    const feed = state.snapshot(1000).feed;
    expect(feed.connected).toBe(true);
    expect(feed.stale).toBe(false);
    expect(feed.error).toBeNull();
  });

  it('reports disconnected and stale after a failure', () => {
    const state = new DraftState(league());
    state.recordPollFailure('ESPN returned 500', 1000);

    const feed = state.snapshot(1000).feed;
    expect(feed.connected).toBe(false);
    expect(feed.stale).toBe(true);
    expect(feed.error).toBe('ESPN returned 500');
    expect(feed.consecutiveFailures).toBe(1);
  });

  it('recovers cleanly once a poll succeeds again', () => {
    const state = new DraftState(league());
    state.recordPollFailure('boom', 1000);
    state.recordPollFailure('boom', 2000);
    state.recordPollSuccess(3000);

    const feed = state.snapshot(3000).feed;
    expect(feed.connected).toBe(true);
    expect(feed.stale).toBe(false);
    expect(feed.consecutiveFailures).toBe(0);
  });

  it('does not cry wolf while a manager is still on the clock', () => {
    const state = new DraftState(league());
    state.applyPicks(picksUpTo(3), 1000);
    state.recordPollSuccess(1000);

    // 90s timer; two minutes of silence is a slow pick, not a broken feed.
    expect(state.snapshot(1000 + 120_000).feed.stale).toBe(false);
  });

  it('flags staleness after two full pick clocks with no picks', () => {
    const state = new DraftState(league());
    state.applyPicks(picksUpTo(3), 1000);
    state.recordPollSuccess(1000);

    // 90s timer -> threshold is 2*90s + 60s = 240s.
    expect(state.snapshot(1000 + 241_000).feed.stale).toBe(true);
  });

  it('never reports stale in manual mode', () => {
    const state = new DraftState(league());
    state.applyPicks(picksUpTo(3), 1000);
    state.recordPollFailure('ESPN is down', 1000);
    state.setMode('manual');

    const feed = state.snapshot(1000 + 999_000).feed;
    expect(feed.stale).toBe(false);
    expect(feed.connected).toBe(true);
  });

  it('does not flag staleness before the draft starts', () => {
    const state = new DraftState(league());
    state.recordPollSuccess(1000);
    expect(state.snapshot(1000 + 999_000).feed.stale).toBe(false);
  });
});

describe('league metadata refresh', () => {
  it('picks up renamed teams without disturbing picks', () => {
    const state = new DraftState(league());
    state.applyPicks(picksUpTo(3), 1000);

    const renamed = league();
    renamed.teams[0] = { ...renamed.teams[0]!, name: 'Renamed', owner: 'New Manager' };
    state.updateLeague(renamed);

    const snapshot = state.snapshot();
    expect(snapshot.teams[0]?.name).toBe('Renamed');
    expect(snapshot.picks).toHaveLength(3);
  });
});
