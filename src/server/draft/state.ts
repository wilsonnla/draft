import type {
  DraftSnapshot,
  DraftStatus,
  FeedHealth,
  FeedMode,
  Pick,
  Player,
  PositionScarcity,
} from '../../shared/types.js';
import { POSITIONS } from '../../shared/types.js';
import type { LeagueInfo } from '../espn/parse.js';
import {
  onDeckAfter,
  roundForOverall,
  roundPickForOverall,
  teamForOverall,
} from '../../shared/order.js';

/** Window of recent picks used to detect a positional run. */
const RUN_WINDOW = 8;
/** Picks of one position within the window before we call it a run. */
const RUN_THRESHOLD = 4;

/**
 * Authoritative in-memory picture of the draft.
 *
 * Picks are keyed by overall pick number, which is what makes the whole design
 * safe: ESPN sends us the complete pick list on every poll, and re-applying an
 * already-seen pick is a no-op. Restarting the server mid-draft loses nothing
 * because the next poll rebuilds everything.
 */
export class DraftState {
  private readonly picks = new Map<number, Pick>();
  private league: LeagueInfo;
  private mode: FeedMode = 'espn';
  private lastPollAt: number | null = null;
  private lastPickAt: number | null = null;
  private lastError: string | null = null;
  private consecutiveFailures = 0;

  constructor(league: LeagueInfo) {
    this.league = league;
  }

  get leagueInfo(): LeagueInfo {
    return this.league;
  }

  get pickCount(): number {
    return this.picks.size;
  }

  /** Refreshes league metadata (team names, order) without disturbing picks. */
  updateLeague(league: LeagueInfo): void {
    this.league = league;
  }

  setMode(mode: FeedMode): void {
    this.mode = mode;
  }

  get feedMode(): FeedMode {
    return this.mode;
  }

  /**
   * Applies a full pick list from ESPN, returning only the picks we had not
   * seen before. The return value is what drives animations and (later) any
   * announce-the-pick behaviour, so it must never include a repeat.
   */
  applyPicks(incoming: Pick[], now: number): Pick[] {
    const fresh: Pick[] = [];

    for (const pick of incoming) {
      if (this.picks.has(pick.overall)) continue;
      this.picks.set(pick.overall, pick);
      fresh.push(pick);
    }

    if (fresh.length > 0) this.lastPickAt = now;
    return fresh.sort((a, b) => a.overall - b.overall);
  }

  /**
   * Records a pick typed in by the commissioner. This is the fallback path,
   * and it deliberately shares the exact same storage and snapshot code as the
   * ESPN path — the board cannot tell the difference, which is the whole point.
   */
  addManualPick(teamId: number, player: Player, now: number): Pick {
    const teamCount = this.league.draftOrder.length;
    const overall = this.nextOverall();

    const pick: Pick = {
      overall,
      round: roundForOverall(overall, teamCount),
      roundPick: roundPickForOverall(overall, teamCount),
      teamId,
      player,
      source: 'manual',
      receivedAt: now,
      rankDelta: player.rank === null ? null : player.rank - overall,
    };

    this.picks.set(overall, pick);
    this.lastPickAt = now;
    return pick;
  }

  /** Removes the most recent pick. Undo for a manual-entry typo. */
  undoLastPick(): Pick | null {
    let maxOverall = 0;
    for (const overall of this.picks.keys()) {
      if (overall > maxOverall) maxOverall = overall;
    }
    if (maxOverall === 0) return null;

    const pick = this.picks.get(maxOverall) ?? null;
    this.picks.delete(maxOverall);
    return pick;
  }

  recordPollSuccess(now: number): void {
    this.lastPollAt = now;
    this.lastError = null;
    this.consecutiveFailures = 0;
  }

  recordPollFailure(message: string, now: number): void {
    this.lastPollAt = now;
    this.lastError = message;
    this.consecutiveFailures += 1;
  }

  /** The next pick to be made, 1-based. */
  private nextOverall(): number {
    let maxOverall = 0;
    for (const overall of this.picks.keys()) {
      if (overall > maxOverall) maxOverall = overall;
    }
    return maxOverall + 1;
  }

  private sortedPicks(): Pick[] {
    return [...this.picks.values()].sort((a, b) => a.overall - b.overall);
  }

  private status(): DraftStatus {
    if (this.picks.size === 0) {
      return this.league.draftInProgress ? 'live' : 'pre';
    }
    if (this.picks.size >= this.league.totalPicks || this.league.draftComplete) {
      return 'complete';
    }
    return 'live';
  }

  private scarcity(picks: Pick[]): PositionScarcity[] {
    const taken = new Map<string, number>();
    for (const pick of picks) {
      taken.set(pick.player.position, (taken.get(pick.player.position) ?? 0) + 1);
    }

    const window = picks.slice(-RUN_WINDOW);
    const recent = new Map<string, number>();
    for (const pick of window) {
      recent.set(pick.player.position, (recent.get(pick.player.position) ?? 0) + 1);
    }

    return POSITIONS.map((position) => ({
      position,
      taken: taken.get(position) ?? 0,
      recentRun: recent.get(position) ?? 0,
    }));
  }

  private runAlert(scarcity: PositionScarcity[], pickCount: number): string | null {
    if (pickCount < RUN_WINDOW) return null;

    // Report the most pronounced run, not just the first one found.
    let leader: PositionScarcity | null = null;
    for (const entry of scarcity) {
      if (entry.recentRun < RUN_THRESHOLD) continue;
      if (!leader || entry.recentRun > leader.recentRun) leader = entry;
    }
    if (!leader) return null;

    const noun = leader.position === 'DST' ? 'defenses' : `${leader.position}s`;
    return `${leader.recentRun} ${noun} gone in the last ${RUN_WINDOW} picks`;
  }

  /**
   * Staleness heuristic.
   *
   * We can only claim the feed is stale if we have a reason to expect movement.
   * Two signals: polling itself is failing, or the draft is live with a known
   * pick timer and nothing has landed in well over a full pick clock. The
   * conservative bias is intentional — a false "stale" banner on the TV is
   * worse than a slightly late one.
   */
  private isStale(now: number, status: DraftStatus): boolean {
    if (this.mode === 'manual') return false;
    if (this.consecutiveFailures > 0) return true;
    if (status !== 'live') return false;

    const timerSec = this.league.timePerSelectionSec;
    if (!timerSec || this.lastPickAt === null) return false;

    // Two full pick clocks plus a minute of slack absorbs a manager who takes
    // their whole timer and a bit of ESPN lag without crying wolf.
    const thresholdMs = timerSec * 2 * 1000 + 60_000;
    return now - this.lastPickAt > thresholdMs;
  }

  private health(now: number, status: DraftStatus): FeedHealth {
    return {
      mode: this.mode,
      connected: this.mode === 'manual' ? true : this.consecutiveFailures === 0,
      lastPollAt: this.lastPollAt,
      lastPickAt: this.lastPickAt,
      stale: this.isStale(now, status),
      error: this.lastError,
      consecutiveFailures: this.consecutiveFailures,
    };
  }

  snapshot(now: number = Date.now()): DraftSnapshot {
    const picks = this.sortedPicks();
    const status = this.status();
    const scarcity = this.scarcity(picks);

    const nextOverall = this.nextOverall();
    const onTheClockTeam =
      status === 'complete'
        ? null
        : teamForOverall(nextOverall, this.league.draftOrder, this.league.snake);

    const teamCount = this.league.draftOrder.length;

    return {
      status,
      leagueName: this.league.leagueName,
      season: this.league.season,
      teams: this.league.teams,
      picks,
      totalRounds: this.league.totalRounds,
      totalPicks: this.league.totalPicks,
      draftOrder: this.league.draftOrder,
      snake: this.league.snake,
      pickTimerSec: this.league.timePerSelectionSec,
      onTheClock:
        onTheClockTeam === null
          ? null
          : {
              teamId: onTheClockTeam,
              overall: nextOverall,
              round: roundForOverall(nextOverall, teamCount),
              roundPick: roundPickForOverall(nextOverall, teamCount),
              onDeck: onDeckAfter(
                nextOverall,
                this.league.draftOrder,
                this.league.snake,
                this.league.totalPicks,
              ),
            },
      scarcity,
      runAlert: this.runAlert(scarcity, picks.length),
      feed: this.health(now, status),
      serverTime: now,
    };
  }
}
