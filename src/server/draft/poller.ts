import type { Pick } from '../../shared/types.js';
import { EspnError, fetchLeague, type EspnCredentials } from '../espn/client.js';
import { parseLeague, parsePicks } from '../espn/parse.js';
import type { PlayerStore } from '../espn/players.js';
import type { DraftState } from './state.js';

const MAX_BACKOFF_MS = 30_000;
/** ±20% jitter so we never fall into a fixed rhythm against ESPN's edge. */
const JITTER = 0.2;

export interface PollerOptions {
  intervalMs: number;
  /** Called whenever the snapshot meaningfully changed. */
  onChange: (newPicks: Pick[]) => void;
}

/**
 * Polls ESPN and folds each response into `DraftState`.
 *
 * Uses a chained `setTimeout` rather than `setInterval`: if a request is slow,
 * the next one waits for it instead of piling up. During a live draft a
 * backlog of overlapping requests is exactly how you get rate-limited at the
 * worst possible moment.
 */
export class Poller {
  private timer: NodeJS.Timeout | null = null;
  private running = false;
  private failures = 0;

  constructor(
    private readonly creds: EspnCredentials,
    private readonly state: DraftState,
    private readonly players: PlayerStore,
    private readonly options: PollerOptions,
  ) {}

  start(): void {
    if (this.running) return;
    this.running = true;
    void this.tick();
  }

  stop(): void {
    this.running = false;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }

  get isRunning(): boolean {
    return this.running;
  }

  /** Runs one poll immediately, outside the schedule. Used by the admin view. */
  async pollNow(): Promise<void> {
    await this.pollOnce();
  }

  private nextDelay(): number {
    const base =
      this.failures === 0
        ? this.options.intervalMs
        : Math.min(this.options.intervalMs * 2 ** this.failures, MAX_BACKOFF_MS);
    const jitter = base * JITTER * (Math.random() * 2 - 1);
    return Math.max(500, Math.round(base + jitter));
  }

  private async tick(): Promise<void> {
    if (!this.running) return;

    await this.pollOnce();

    if (!this.running) return;
    this.timer = setTimeout(() => void this.tick(), this.nextDelay());
  }

  private async pollOnce(): Promise<void> {
    const now = Date.now();

    try {
      const raw = await fetchLeague(this.creds);
      const league = parseLeague(raw, this.creds.season);

      const wasHealthy = this.failures === 0;
      this.failures = 0;

      // Team names and draft order can still change right up to the first
      // pick, so refresh them on every poll rather than trusting startup.
      this.state.updateLeague(league);
      this.state.recordPollSuccess(now);

      const picks = parsePicks(raw, this.players, now, league.teams.length);
      const newPicks = this.state.applyPicks(picks, now);

      // Push an update on new picks, and also on the transition back to
      // healthy so the board can clear its warning banner promptly.
      if (newPicks.length > 0 || !wasHealthy) {
        this.options.onChange(newPicks);
      }
    } catch (error) {
      this.failures += 1;
      const message =
        error instanceof EspnError
          ? error.message
          : error instanceof Error
            ? error.message
            : String(error);

      this.state.recordPollFailure(message, now);
      console.error(`[poller] poll failed (${this.failures}x): ${message}`);

      // Surface the first failure right away so the banner appears quickly,
      // then stay quiet while retrying to avoid spamming every client.
      if (this.failures === 1) this.options.onChange([]);
    }
  }
}
