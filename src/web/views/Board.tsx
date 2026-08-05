import { useEffect, useRef } from 'react';
import type { DraftSnapshot, Pick } from '../../shared/types';
import { useDraft, teamById } from '../lib/useDraft';
import { teamLabel, verdictFor } from '../lib/format';
import { StatusPill } from '../components/StatusPill';
import { RosterGrid } from '../components/RosterGrid';
import { PickClock } from '../components/PickClock';
import { PasscodeGate } from '../components/PasscodeGate';

/** How many recent picks the feed shows. */
const FEED_LENGTH = 12;

function OnTheClockPanel({
  snapshot,
  clockOffset,
}: {
  snapshot: DraftSnapshot;
  clockOffset: number;
}) {
  const onTheClock = snapshot.onTheClock;

  if (!onTheClock) {
    return (
      <section className="clock">
        <div className="clock__label">Draft complete</div>
        <div className="clock__team">That&rsquo;s a wrap</div>
        <div className="clock__meta">
          {snapshot.picks.length} picks &middot; {snapshot.teams.length} teams
        </div>
      </section>
    );
  }

  const team = teamById(snapshot, onTheClock.teamId);
  const onDeckNames = onTheClock.onDeck.map((id) => teamLabel(teamById(snapshot, id)));
  const isPre = snapshot.status === 'pre';

  return (
    <section className={`clock${isPre ? '' : ' clock--active'}`}>
      <div className="clock__label">{isPre ? 'First pick' : 'On the clock'}</div>
      <div className="clock__team">{teamLabel(team)}</div>
      <div className="clock__meta">
        Round {onTheClock.round} &middot; Pick {onTheClock.roundPick} &middot; #
        {onTheClock.overall} overall
      </div>
      <PickClock snapshot={snapshot} clockOffset={clockOffset} />
      {onDeckNames.length > 0 && (
        <div className="clock__ondeck">
          On deck: <strong>{onDeckNames.join('  →  ')}</strong>
        </div>
      )}
    </section>
  );
}

function FeedItem({
  pick,
  snapshot,
  isNew,
}: {
  pick: Pick;
  snapshot: DraftSnapshot;
  isNew: boolean;
}) {
  const team = teamById(snapshot, pick.teamId);
  const verdict = verdictFor(pick);

  return (
    <li
      className={`feed-item pos-${pick.player.position}${isNew ? ' feed-item--new' : ''}`}
    >
      <span className="feed-item__num">{pick.overall}</span>
      <span className="feed-item__player">
        <span className="feed-item__name">{pick.player.name}</span>
        <span className="feed-item__sub">
          <span className="pos-tag">{pick.player.position}</span>
          {pick.player.proTeam ? ` ${pick.player.proTeam}` : ''} &middot; {teamLabel(team)}
        </span>
      </span>
      {verdict && (
        <span className={`feed-item__verdict verdict--${verdict.kind}`}>{verdict.label}</span>
      )}
    </li>
  );
}

function PickFeed({
  snapshot,
  highlighted,
}: {
  snapshot: DraftSnapshot;
  highlighted: Set<number>;
}) {
  const listRef = useRef<HTMLUListElement>(null);
  const recent = [...snapshot.picks].reverse().slice(0, FEED_LENGTH);

  // Newest is at the top, so keep the view pinned there as picks arrive.
  useEffect(() => {
    listRef.current?.scrollTo({ top: 0 });
  }, [snapshot.picks.length]);

  return (
    <section className="feed">
      <h2 className="feed__title">Recent picks</h2>
      {recent.length === 0 ? (
        <div className="feed__empty">No picks yet. The board fills in as they happen.</div>
      ) : (
        <ul className="feed__list" ref={listRef}>
          {recent.map((pick) => (
            <FeedItem
              key={pick.overall}
              pick={pick}
              snapshot={snapshot}
              isNew={highlighted.has(pick.overall)}
            />
          ))}
        </ul>
      )}
    </section>
  );
}

function Ticker({ snapshot }: { snapshot: DraftSnapshot }) {
  return (
    <footer className="ticker">
      <span className="ticker__label">Drafted</span>
      <div className="ticker__items">
        {snapshot.scarcity.map((entry) => (
          <span key={entry.position} className={`ticker__item pos-${entry.position}`}>
            <span className="ticker__pos">{entry.position}</span>
            <span className="ticker__count">{entry.taken}</span>
          </span>
        ))}
      </div>
      {snapshot.runAlert && <span className="ticker__run">🔥 {snapshot.runAlert}</span>}
    </footer>
  );
}

/**
 * The TV view. Fills the screen, never scrolls as a page, and is built to be
 * read from across the room.
 */
export function Board() {
  const { snapshot, connection, highlighted, clockOffset } = useDraft();

  // Keep the TV awake. A board that blanks out in round 6 defeats the point,
  // and this is far more reliable than asking someone to change OS settings on
  // whatever machine is plugged into the HDMI port.
  useEffect(() => {
    let sentinel: WakeLockSentinel | null = null;
    let cancelled = false;

    const request = async () => {
      if (!('wakeLock' in navigator)) return;
      try {
        const lock = await navigator.wakeLock.request('screen');
        if (cancelled) {
          void lock.release();
          return;
        }
        sentinel = lock;
      } catch {
        /* denied or unsupported — nothing we can do about it */
      }
    };

    void request();
    // The lock is dropped whenever the tab is hidden, so re-take it on return.
    const onVisible = () => {
      if (document.visibilityState === 'visible') void request();
    };
    document.addEventListener('visibilitychange', onVisible);

    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', onVisible);
      void sentinel?.release().catch(() => {});
    };
  }, []);

  if (connection === 'unauthorized') return <PasscodeGate />;

  if (!snapshot) {
    return (
      <div className="center-screen">
        <div className="center-screen__inner" style={{ textAlign: 'center' }}>
          <div className="big-name">Draft War Room</div>
          <p className="muted">
            {connection === 'closed' ? 'Reconnecting…' : 'Connecting to the draft…'}
          </p>
        </div>
      </div>
    );
  }

  const showStaleBanner = connection === 'open' && snapshot.feed.mode === 'espn' &&
    (!snapshot.feed.connected || snapshot.feed.stale);

  return (
    <div className="board">
      <div>
        <header className="board__header">
          <div className="board__league">{snapshot.leagueName}</div>
          <div className="board__progress">
            {snapshot.picks.length} / {snapshot.totalPicks} picks
            {snapshot.onTheClock ? ` · Round ${snapshot.onTheClock.round}` : ''}
          </div>
          <StatusPill connection={connection} feed={snapshot.feed} />
        </header>

        {/* Never let the room believe a frozen board is live. */}
        {showStaleBanner && (
          <div className="banner">
            {snapshot.feed.connected
              ? 'No picks seen in a while — the ESPN feed may be behind. Switch to manual mode in /admin if it stays stuck.'
              : `Can't reach ESPN right now (retrying). ${snapshot.feed.error ?? ''}`}
          </div>
        )}
        {snapshot.feed.mode === 'manual' && (
          <div className="banner banner--manual">
            Manual mode — picks are being entered by hand from /admin.
          </div>
        )}
      </div>

      <div className="board__body">
        <div className="board__left">
          <OnTheClockPanel snapshot={snapshot} clockOffset={clockOffset} />
          <PickFeed snapshot={snapshot} highlighted={highlighted} />
        </div>
        <RosterGrid snapshot={snapshot} highlighted={highlighted} />
      </div>

      <Ticker snapshot={snapshot} />
    </div>
  );
}
