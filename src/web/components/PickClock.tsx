import { useEffect, useState } from 'react';
import type { DraftSnapshot } from '../../shared/types';

interface Props {
  snapshot: DraftSnapshot;
  clockOffset: number;
}

/**
 * Countdown for the pick in progress.
 *
 * ESPN does not publish the current pick's deadline, so this is derived: the
 * league's pick timer, counting down from when the previous pick landed. It
 * renders nothing when there is no timer set or no pick to count from, which
 * is the honest answer — better a missing clock than a confidently wrong one
 * on a screen everyone is watching.
 */
export function PickClock({ snapshot, clockOffset }: Props) {
  const [now, setNow] = useState(() => Date.now() + clockOffset);

  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now() + clockOffset), 250);
    return () => window.clearInterval(id);
  }, [clockOffset]);

  const { pickTimerSec, feed, status } = snapshot;
  if (status !== 'live' || !pickTimerSec || feed.lastPickAt === null) return null;

  const elapsedMs = now - feed.lastPickAt;
  const remainingSec = Math.max(0, Math.ceil((pickTimerSec * 1000 - elapsedMs) / 1000));
  const minutes = Math.floor(remainingSec / 60);
  const seconds = remainingSec % 60;

  const urgent = remainingSec <= 15 && remainingSec > 0;
  const expired = remainingSec === 0;

  return (
    <div
      className="clock__meta"
      style={{
        color: expired ? 'var(--danger)' : urgent ? 'var(--accent)' : undefined,
        fontVariantNumeric: 'tabular-nums',
      }}
    >
      {expired ? (
        <>On the clock &mdash; over time</>
      ) : (
        <>
          ~{minutes}:{String(seconds).padStart(2, '0')} left
        </>
      )}
    </div>
  );
}
