/**
 * The wire contract between server and browser.
 *
 * Design note: the server always sends a *complete* snapshot rather than
 * incremental patches. A full draft is ~200 picks, so a snapshot is tens of
 * kilobytes and only goes out when something actually changed. In exchange we
 * get a property that matters a lot on draft night: a client can never drift
 * out of sync with the server, and a phone that joins in round 9 is correct
 * the instant it connects. `newPicks` rides along purely so the UI knows what
 * to animate.
 */

export type Position = 'QB' | 'RB' | 'WR' | 'TE' | 'K' | 'DST' | 'UNKNOWN';

export const POSITIONS: Position[] = ['QB', 'RB', 'WR', 'TE', 'K', 'DST'];

export interface Player {
  id: number;
  name: string;
  position: Position;
  /** NFL team abbreviation, e.g. "SF". Empty string when unknown. */
  proTeam: string;
  /** ESPN's preseason draft rank. Used for reach/value math. Null if unranked. */
  rank: number | null;
}

export interface Team {
  id: number;
  /** Fantasy team name, e.g. "Regular Season Chumps". */
  name: string;
  abbrev: string;
  /** Manager's display name. Falls back to team name when ESPN hides it. */
  owner: string;
  logo: string | null;
}

export interface Pick {
  /** 1-based pick number across the whole draft. The canonical pick identity. */
  overall: number;
  round: number;
  roundPick: number;
  teamId: number;
  player: Player;
  source: 'espn' | 'manual';
  /** Server clock (ms epoch) when this pick was first observed. */
  receivedAt: number;
  /**
   * How far this pick deviated from the player's rank. Negative = taken later
   * than rank (value), positive = taken earlier (reach). Null when unranked.
   */
  rankDelta: number | null;
}

export interface OnTheClock {
  teamId: number;
  overall: number;
  round: number;
  roundPick: number;
  /** Team ids picking after the current one, nearest first. */
  onDeck: number[];
}

export interface PositionScarcity {
  position: Position;
  /** Drafted so far at this position. */
  taken: number;
  /** How many of this position went in the last 10 picks — drives run alerts. */
  recentRun: number;
}

export type FeedMode = 'espn' | 'manual';

export interface FeedHealth {
  mode: FeedMode;
  /** True when the last ESPN poll succeeded. Always true in manual mode. */
  connected: boolean;
  lastPollAt: number | null;
  lastPickAt: number | null;
  /**
   * True when we believe the feed has fallen behind reality. Drives the
   * board's warning banner — we would rather admit uncertainty than show a
   * frozen board to a room of people who think it is live.
   */
  stale: boolean;
  error: string | null;
  consecutiveFailures: number;
}

export type DraftStatus = 'pre' | 'live' | 'complete';

export interface DraftSnapshot {
  status: DraftStatus;
  leagueName: string;
  season: number;
  teams: Team[];
  picks: Pick[];
  totalRounds: number;
  totalPicks: number;
  /** Team ids in round-1 pick order. */
  draftOrder: number[];
  snake: boolean;
  /**
   * League pick clock in seconds, or null if unset.
   *
   * ESPN does not expose the live deadline for the current pick, so the board
   * derives its countdown from this plus the time the last pick landed. That
   * makes it an estimate, not ESPN's authoritative clock — close enough to
   * build tension in the room, not something to argue over.
   */
  pickTimerSec: number | null;
  onTheClock: OnTheClock | null;
  scarcity: PositionScarcity[];
  /** Human-readable run alert, e.g. "4 RBs gone in the last 6 picks". */
  runAlert: string | null;
  feed: FeedHealth;
  /** Server clock, so clients can correct for device clock skew. */
  serverTime: number;
}

export type ServerMessage =
  | { type: 'update'; snapshot: DraftSnapshot; newPicks: Pick[] }
  | { type: 'error'; message: string };

export type ClientMessage = { type: 'ping' };
