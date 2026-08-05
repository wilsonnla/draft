import type { Pick, Team } from '../../shared/types';

/** Picks a player must beat their rank by before we call it out on the board. */
const VERDICT_THRESHOLD = 12;

export interface Verdict {
  label: string;
  kind: 'reach' | 'steal';
}

/**
 * Turns a pick's rank delta into a callout, or null when it was unremarkable.
 *
 * Deliberately quiet: if every pick got a verdict the board would be noise and
 * people would stop reading it. Only genuine outliers earn a tag.
 */
export function verdictFor(pick: Pick): Verdict | null {
  if (pick.rankDelta === null) return null;
  if (pick.rankDelta >= VERDICT_THRESHOLD) {
    return { label: `REACH +${pick.rankDelta}`, kind: 'reach' };
  }
  if (pick.rankDelta <= -VERDICT_THRESHOLD) {
    return { label: `STEAL ${pick.rankDelta}`, kind: 'steal' };
  }
  return null;
}

export function teamLabel(team: Team | null | undefined, fallback = 'TBD'): string {
  if (!team) return fallback;
  return team.owner || team.name || fallback;
}

/**
 * Short label for tight spaces like grid column headers.
 *
 * Prefers the manager's name over the ESPN abbreviation: people recognise
 * "Priya" instantly, whereas auto-generated abbrevs like "TM4" mean nothing to
 * anyone in the room. Falls back to the abbrev when there's no owner name.
 */
export function teamShort(team: Team | null | undefined, fallback = '—'): string {
  if (!team) return fallback;
  const owner = team.owner.trim();
  if (owner) {
    // Column widths are tight, so use the first name where there is one.
    const firstName = owner.split(/\s+/)[0];
    return firstName && firstName.length >= 2 ? firstName : owner;
  }
  return team.abbrev || team.name || fallback;
}

/**
 * Formats a timestamp in the viewer's own timezone.
 *
 * Everyone at the party shares a clock, but the remote manager does not — so
 * every time we show one, we show it in whatever zone the viewer is actually
 * sitting in rather than the host's.
 */
export function localTime(ms: number): string {
  return new Date(ms).toLocaleTimeString(undefined, {
    hour: 'numeric',
    minute: '2-digit',
  });
}

export function relativeSince(ms: number | null, now: number): string {
  if (ms === null) return 'never';
  const seconds = Math.max(0, Math.round((now - ms) / 1000));
  if (seconds < 60) return `${seconds}s ago`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ${seconds % 60}s ago`;
  return `${Math.floor(minutes / 60)}h ${minutes % 60}m ago`;
}
