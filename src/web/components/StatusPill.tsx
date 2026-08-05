import type { ConnectionState } from '../lib/useDraft';
import type { FeedHealth } from '../../shared/types';

interface Props {
  connection: ConnectionState;
  feed: FeedHealth | null;
}

/**
 * One glanceable indicator of whether what you're looking at is actually live.
 *
 * There are two independent things that can be wrong — the browser's socket to
 * our server, and our server's feed from ESPN — and they fail differently. The
 * socket is checked first because if that's down, nothing else on screen can
 * be trusted to be current.
 */
export function StatusPill({ connection, feed }: Props) {
  let kind: 'ok' | 'warn' | 'bad' = 'ok';
  let label = 'Live';

  if (connection === 'connecting') {
    kind = 'warn';
    label = 'Connecting…';
  } else if (connection === 'unauthorized') {
    kind = 'bad';
    label = 'Bad passcode';
  } else if (connection === 'closed') {
    kind = 'bad';
    label = 'Reconnecting…';
  } else if (feed?.mode === 'manual') {
    kind = 'warn';
    label = 'Manual mode';
  } else if (feed && !feed.connected) {
    kind = 'bad';
    label = 'ESPN feed down';
  } else if (feed?.stale) {
    kind = 'warn';
    label = 'Feed may be stale';
  }

  return (
    <span className={`status-pill status-pill--${kind}`} role="status">
      <span className="status-pill__dot" aria-hidden="true" />
      {label}
    </span>
  );
}
