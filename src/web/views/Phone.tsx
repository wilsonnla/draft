import { useEffect, useState } from 'react';
import { useDraft, teamById, picksForTeam } from '../lib/useDraft';
import { teamLabel, verdictFor, localTime } from '../lib/format';
import { StatusPill } from '../components/StatusPill';
import { PasscodeGate } from '../components/PasscodeGate';
import { picksUntilTeam } from '../../shared/order';

const MY_TEAM_KEY = 'draft-war-room-team';

/**
 * The companion view.
 *
 * Deliberately thin. Nobody drafts from here — ESPN is still the draft app —
 * so this answers only the questions you'd otherwise have to switch apps for:
 * who's up, how long until I'm up, and what does my roster look like so far.
 */
export function Phone() {
  const { snapshot, connection } = useDraft();
  const [myTeamId, setMyTeamId] = useState<number | null>(() => {
    const stored = window.localStorage.getItem(MY_TEAM_KEY);
    return stored ? Number(stored) : null;
  });

  useEffect(() => {
    if (myTeamId === null) window.localStorage.removeItem(MY_TEAM_KEY);
    else window.localStorage.setItem(MY_TEAM_KEY, String(myTeamId));
  }, [myTeamId]);

  if (connection === 'unauthorized') return <PasscodeGate />;

  if (!snapshot) {
    return (
      <div className="center-screen">
        <p className="muted">
          {connection === 'closed' ? 'Reconnecting…' : 'Connecting to the draft…'}
        </p>
      </div>
    );
  }

  const onTheClock = snapshot.onTheClock;
  const onClockTeam = teamById(snapshot, onTheClock?.teamId);
  const myTeam = teamById(snapshot, myTeamId);
  const myPicks = myTeamId === null ? [] : picksForTeam(snapshot, myTeamId);

  const untilMyTurn =
    myTeamId === null || !onTheClock
      ? null
      : picksUntilTeam(
          myTeamId,
          onTheClock.overall,
          snapshot.draftOrder,
          snapshot.snake,
          snapshot.totalPicks,
        );

  return (
    <div className="page">
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: '0.75rem',
        }}
      >
        <h1>{snapshot.leagueName}</h1>
        <StatusPill connection={connection} feed={snapshot.feed} />
      </div>
      <p className="muted" style={{ marginTop: 0 }}>
        {snapshot.picks.length} of {snapshot.totalPicks} picks
        {snapshot.feed.lastPickAt !== null && (
          <> &middot; last pick {localTime(snapshot.feed.lastPickAt)}</>
        )}
      </p>

      <div className="card card--highlight">
        <div className="muted" style={{ fontSize: '0.72rem', letterSpacing: '0.14em' }}>
          {onTheClock ? 'ON THE CLOCK' : 'DRAFT COMPLETE'}
        </div>
        <div className="big-name">
          {onTheClock ? teamLabel(onClockTeam) : "That's a wrap"}
        </div>
        {onTheClock && (
          <div className="muted">
            Round {onTheClock.round} &middot; Pick {onTheClock.roundPick} &middot; #
            {onTheClock.overall} overall
          </div>
        )}
        {snapshot.runAlert && (
          <div className="notice notice--ok" style={{ marginTop: '0.75rem' }}>
            🔥 {snapshot.runAlert}
          </div>
        )}
      </div>

      <h2>Your team</h2>
      <div className="card">
        <div className="field">
          <label htmlFor="team">Which team are you?</label>
          <select
            id="team"
            value={myTeamId ?? ''}
            onChange={(event) =>
              setMyTeamId(event.target.value ? Number(event.target.value) : null)
            }
          >
            <option value="">Choose…</option>
            {snapshot.teams.map((team) => (
              <option key={team.id} value={team.id}>
                {team.owner} — {team.name}
              </option>
            ))}
          </select>
        </div>

        {myTeam && (
          <>
            <div className="row" style={{ marginTop: '0.5rem' }}>
              <span className="muted">Your next pick</span>
              <strong>
                {untilMyTurn === null
                  ? '—'
                  : untilMyTurn === 0
                    ? "You're up!"
                    : `${untilMyTurn} pick${untilMyTurn === 1 ? '' : 's'} away`}
              </strong>
            </div>
            <div className="row">
              <span className="muted">Players drafted</span>
              <strong>{myPicks.length}</strong>
            </div>
          </>
        )}
      </div>

      {myTeam && myPicks.length > 0 && (
        <>
          <h2>Your roster</h2>
          <div className="card">
            {myPicks.map((pick) => {
              const verdict = verdictFor(pick);
              return (
                <div className="row" key={pick.overall}>
                  <span>
                    <span className={`pos-tag pos-${pick.player.position}`}>
                      {pick.player.position}
                    </span>{' '}
                    <strong>{pick.player.name}</strong>
                    <span className="muted"> · R{pick.round}</span>
                  </span>
                  {verdict && (
                    <span className={`verdict--${verdict.kind}`} style={{ fontWeight: 700 }}>
                      {verdict.label}
                    </span>
                  )}
                </div>
              );
            })}
          </div>
        </>
      )}

      <h2>Last 8 picks</h2>
      <div className="card">
        {snapshot.picks.length === 0 ? (
          <span className="muted">Nothing yet.</span>
        ) : (
          [...snapshot.picks]
            .reverse()
            .slice(0, 8)
            .map((pick) => (
              <div className="row" key={pick.overall}>
                <span>
                  <span className="muted">{pick.overall}.</span>{' '}
                  <strong>{pick.player.name}</strong>{' '}
                  <span className={`pos-tag pos-${pick.player.position}`}>
                    {pick.player.position}
                  </span>
                </span>
                <span className="muted">{teamLabel(teamById(snapshot, pick.teamId))}</span>
              </div>
            ))
        )}
      </div>
    </div>
  );
}
