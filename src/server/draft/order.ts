/**
 * Pick-order math. Pure functions, no state — this is the piece most worth
 * getting exactly right, because "who is on the clock" being wrong is the one
 * bug the whole room would notice instantly.
 */

/** 1-based round containing a given overall pick. */
export function roundForOverall(overall: number, teamCount: number): number {
  if (teamCount <= 0) return 1;
  return Math.floor((overall - 1) / teamCount) + 1;
}

/** 1-based slot within its round for a given overall pick. */
export function roundPickForOverall(overall: number, teamCount: number): number {
  if (teamCount <= 0) return overall;
  return ((overall - 1) % teamCount) + 1;
}

/**
 * Which team owns a given overall pick.
 *
 * In a snake draft even rounds run in reverse, so the team picking last in
 * round 1 picks first in round 2. Returns null when the pick is past the end
 * of the draft or the order is empty.
 */
export function teamForOverall(
  overall: number,
  draftOrder: readonly number[],
  snake: boolean,
): number | null {
  const teamCount = draftOrder.length;
  if (teamCount === 0 || overall < 1) return null;

  const round = roundForOverall(overall, teamCount);
  const slot = roundPickForOverall(overall, teamCount);

  const index = snake && round % 2 === 0 ? teamCount - slot : slot - 1;
  return draftOrder[index] ?? null;
}

/**
 * Team ids for the `count` picks following `overall`, nearest first.
 * Stops early at the end of the draft rather than wrapping.
 */
export function onDeckAfter(
  overall: number,
  draftOrder: readonly number[],
  snake: boolean,
  totalPicks: number,
  count = 2,
): number[] {
  const result: number[] = [];
  for (let n = overall + 1; n <= totalPicks && result.length < count; n++) {
    const teamId = teamForOverall(n, draftOrder, snake);
    if (teamId === null) break;
    result.push(teamId);
  }
  return result;
}

/**
 * How many picks until `teamId` is up again, counting from `fromOverall`.
 * Returns null if they have no picks left. Powers the phone view's "you're up
 * in 4 picks" line.
 */
export function picksUntilTeam(
  teamId: number,
  fromOverall: number,
  draftOrder: readonly number[],
  snake: boolean,
  totalPicks: number,
): number | null {
  for (let n = fromOverall; n <= totalPicks; n++) {
    if (teamForOverall(n, draftOrder, snake) === teamId) return n - fromOverall;
  }
  return null;
}
