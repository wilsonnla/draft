import { describe, it, expect } from 'vitest';
import {
  onDeckAfter,
  picksUntilTeam,
  roundForOverall,
  roundPickForOverall,
  teamForOverall,
} from '../src/server/draft/order.js';

const ORDER = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
const TEAMS = ORDER.length;

describe('round math', () => {
  it('maps overall picks to rounds', () => {
    expect(roundForOverall(1, TEAMS)).toBe(1);
    expect(roundForOverall(12, TEAMS)).toBe(1);
    expect(roundForOverall(13, TEAMS)).toBe(2);
    expect(roundForOverall(24, TEAMS)).toBe(2);
    expect(roundForOverall(25, TEAMS)).toBe(3);
  });

  it('maps overall picks to their slot within the round', () => {
    expect(roundPickForOverall(1, TEAMS)).toBe(1);
    expect(roundPickForOverall(12, TEAMS)).toBe(12);
    expect(roundPickForOverall(13, TEAMS)).toBe(1);
  });
});

describe('teamForOverall — snake', () => {
  it('runs forward in odd rounds', () => {
    expect(teamForOverall(1, ORDER, true)).toBe(1);
    expect(teamForOverall(5, ORDER, true)).toBe(5);
    expect(teamForOverall(12, ORDER, true)).toBe(12);
  });

  it('reverses in even rounds', () => {
    // The turn: team 12 picks 12th and 13th back to back.
    expect(teamForOverall(13, ORDER, true)).toBe(12);
    expect(teamForOverall(14, ORDER, true)).toBe(11);
    expect(teamForOverall(24, ORDER, true)).toBe(1);
  });

  it('reverses back in odd rounds', () => {
    // ...and team 1 picks 24th and 25th back to back.
    expect(teamForOverall(25, ORDER, true)).toBe(1);
    expect(teamForOverall(36, ORDER, true)).toBe(12);
  });

  it('covers every team exactly once per round', () => {
    for (let round = 1; round <= 4; round++) {
      const seen = new Set<number>();
      for (let slot = 1; slot <= TEAMS; slot++) {
        const overall = (round - 1) * TEAMS + slot;
        const teamId = teamForOverall(overall, ORDER, true);
        expect(teamId).not.toBeNull();
        seen.add(teamId as number);
      }
      expect(seen.size).toBe(TEAMS);
    }
  });
});

describe('teamForOverall — linear', () => {
  it('never reverses', () => {
    expect(teamForOverall(13, ORDER, false)).toBe(1);
    expect(teamForOverall(24, ORDER, false)).toBe(12);
  });
});

describe('teamForOverall — edges', () => {
  it('returns null for an empty draft order', () => {
    expect(teamForOverall(1, [], true)).toBeNull();
  });

  it('returns null for a non-positive pick number', () => {
    expect(teamForOverall(0, ORDER, true)).toBeNull();
  });

  it('handles a non-standard draft order', () => {
    const shuffled = [7, 3, 11, 1];
    expect(teamForOverall(1, shuffled, true)).toBe(7);
    expect(teamForOverall(4, shuffled, true)).toBe(1);
    expect(teamForOverall(5, shuffled, true)).toBe(1);
    expect(teamForOverall(8, shuffled, true)).toBe(7);
  });
});

describe('onDeckAfter', () => {
  it('lists the next teams in order', () => {
    expect(onDeckAfter(1, ORDER, true, 192, 2)).toEqual([2, 3]);
  });

  it('follows the snake around the turn', () => {
    expect(onDeckAfter(11, ORDER, true, 192, 3)).toEqual([12, 12, 11]);
  });

  it('stops at the end of the draft instead of wrapping', () => {
    expect(onDeckAfter(191, ORDER, true, 192, 3)).toEqual([teamForOverall(192, ORDER, true)]);
    expect(onDeckAfter(192, ORDER, true, 192, 3)).toEqual([]);
  });
});

describe('picksUntilTeam', () => {
  it('returns 0 when the team is on the clock', () => {
    expect(picksUntilTeam(3, 3, ORDER, true, 192)).toBe(0);
  });

  it('counts forward to the next turn', () => {
    // After pick 3, team 1 waits until pick 24 (the round-2 turn).
    expect(picksUntilTeam(1, 4, ORDER, true, 192)).toBe(20);
  });

  it('returns null when the team has no picks left', () => {
    expect(picksUntilTeam(5, 190, ORDER, true, 192)).toBeNull();
  });
});
