import { useEffect, useRef, useState } from 'react';
import type { FeedMode, Pick, Player } from '../../shared/types';
import { useDraft, teamById } from '../lib/useDraft';
import { apiFetch } from '../lib/passcode';
import { teamLabel, relativeSince, localTime } from '../lib/format';
import { teamForOverall } from '../../shared/order';
import { StatusPill } from '../components/StatusPill';
import { PasscodeGate } from '../components/PasscodeGate';

interface Notice {
  kind: 'ok' | 'error';
  message: string;
}

/**
 * Commissioner controls, and the reason this whole thing is safe to rely on.
 *
 * ESPN's draft endpoint is undocumented, so the honest position is that it
 * might lag or stop during a live draft. Manual mode is the answer: one person
 * types picks as they're called and the board behaves identically, because
 * manual picks go through exactly the same state path as ESPN ones.
 */
export function Admin() {
  const { snapshot, connection } = useDraft();
  const [notice, setNotice] = useState<Notice | null>(null);
  const [busy, setBusy] = useState(false);

  const [teamId, setTeamId] = useState<number | ''>('');
  const [query, setQuery] = useState('');
  const [suggestions, setSuggestions] = useState<Player[]>([]);
  const searchSeq = useRef(0);

  // Point the selector at whoever is on the clock while it is still empty.
  //
  // Recording a pick advances it, so this only ever fires for the first pick
  // entered in a session — which is exactly the moment it matters. Otherwise
  // falling back to manual mid-draft means the first thing you do, with the
  // room watching, is hunt for the right manager in a dropdown that is ordered
  // by team id rather than by who is up.
  useEffect(() => {
    if (teamId !== '' || !snapshot?.onTheClock) return;
    setTeamId(snapshot.onTheClock.teamId);
  }, [snapshot, teamId]);

  // Debounced player search for the manual-entry box.
  useEffect(() => {
    const term = query.trim();
    if (term.length < 2) {
      setSuggestions([]);
      return;
    }

    const seq = ++searchSeq.current;
    const timer = window.setTimeout(async () => {
      try {
        const result = await apiFetch<{ players: Player[] }>(
          `/api/players/search?q=${encodeURIComponent(term)}`,
        );
        // Drop responses that arrived out of order behind a newer query.
        if (seq === searchSeq.current) setSuggestions(result.players);
      } catch {
        if (seq === searchSeq.current) setSuggestions([]);
      }
    }, 180);

    return () => window.clearTimeout(timer);
  }, [query]);

  if (connection === 'unauthorized') return <PasscodeGate />;

  const run = async (label: string, fn: () => Promise<unknown>) => {
    setBusy(true);
    setNotice(null);
    try {
      await fn();
      setNotice({ kind: 'ok', message: label });
    } catch (error) {
      setNotice({
        kind: 'error',
        message: error instanceof Error ? error.message : 'Something went wrong.',
      });
    } finally {
      setBusy(false);
    }
  };

  const submitPick = (player?: Player) => {
    if (teamId === '') {
      setNotice({ kind: 'error', message: 'Pick a team first.' });
      return;
    }
    const name = query.trim();
    if (!player && !name) {
      setNotice({ kind: 'error', message: 'Enter a player.' });
      return;
    }

    const body = player
      ? { teamId, playerId: player.id }
      : { teamId, playerName: name };

    void run(`Recorded ${player?.name ?? name}.`, async () => {
      const result = await apiFetch<{ pick: Pick }>('/api/picks/manual', {
        method: 'POST',
        body: JSON.stringify(body),
      });
      setQuery('');
      setSuggestions([]);
      // Advance the team selector to whoever is up next, so entering a run of
      // picks is a rhythm rather than a chore.
      const nextTeam = snapshot
        ? teamForOverall(result.pick.overall + 1, snapshot.draftOrder, snapshot.snake)
        : null;
      if (nextTeam !== null) setTeamId(nextTeam);
    });
  };

  const setMode = (mode: FeedMode) =>
    run(`Switched to ${mode} mode.`, () =>
      apiFetch('/api/mode', { method: 'POST', body: JSON.stringify({ mode }) }),
    );

  const now = Date.now();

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
        <h1>Admin</h1>
        <StatusPill connection={connection} feed={snapshot?.feed ?? null} />
      </div>

      {!snapshot ? (
        <p className="muted">
          {connection === 'closed' ? 'Reconnecting…' : 'Connecting…'}
        </p>
      ) : (
        <>
          <h2>Feed</h2>
          <div className="card">
            <div className="row">
              <span className="muted">Mode</span>
              <strong>{snapshot.feed.mode === 'espn' ? 'ESPN (polling)' : 'Manual entry'}</strong>
            </div>
            <div className="row">
              <span className="muted">ESPN reachable</span>
              <strong style={{ color: snapshot.feed.connected ? 'var(--ok)' : 'var(--danger)' }}>
                {snapshot.feed.connected ? 'yes' : 'no'}
              </strong>
            </div>
            <div className="row">
              <span className="muted">Last poll</span>
              <strong>{relativeSince(snapshot.feed.lastPollAt, now)}</strong>
            </div>
            <div className="row">
              <span className="muted">Last pick</span>
              <strong>
                {snapshot.feed.lastPickAt === null
                  ? 'none'
                  : `${localTime(snapshot.feed.lastPickAt)} (${relativeSince(snapshot.feed.lastPickAt, now)})`}
              </strong>
            </div>
            <div className="row">
              <span className="muted">Picks recorded</span>
              <strong>
                {snapshot.picks.length} / {snapshot.totalPicks}
              </strong>
            </div>
            {snapshot.feed.error && (
              <div className="notice notice--error">{snapshot.feed.error}</div>
            )}

            <div className="button-row">
              <button
                disabled={busy || snapshot.feed.mode === 'espn'}
                onClick={() => void setMode('espn')}
              >
                Use ESPN feed
              </button>
              <button
                disabled={busy || snapshot.feed.mode === 'manual'}
                onClick={() => void setMode('manual')}
              >
                Switch to manual
              </button>
              <button
                disabled={busy || snapshot.feed.mode === 'manual'}
                onClick={() => void run('Polled ESPN.', () => apiFetch('/api/poll', { method: 'POST' }))}
              >
                Poll now
              </button>
            </div>
          </div>

          <h2>Enter a pick by hand</h2>
          <div className="card">
            <p className="muted" style={{ marginTop: 0, fontSize: '0.85rem' }}>
              Works in either mode, but switch to manual first if ESPN is stuck — otherwise
              polling will keep adding its own picks alongside yours.
            </p>

            <div className="field">
              <label htmlFor="admin-team">Team</label>
              <select
                id="admin-team"
                value={teamId}
                onChange={(event) =>
                  setTeamId(event.target.value ? Number(event.target.value) : '')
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

            <div className="field">
              <label htmlFor="admin-player">Player</label>
              <input
                id="admin-player"
                type="text"
                autoComplete="off"
                placeholder="Start typing a name…"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    event.preventDefault();
                    submitPick(suggestions[0]);
                  }
                }}
              />
              {suggestions.length > 0 && (
                <div className="suggestions">
                  {suggestions.map((player) => (
                    <button
                      key={player.id}
                      className="suggestion"
                      disabled={busy}
                      onClick={() => submitPick(player)}
                    >
                      <span>
                        {player.name}{' '}
                        <span className={`pos-tag pos-${player.position}`}>
                          {player.position}
                        </span>
                      </span>
                      <span className="muted">
                        {player.proTeam}
                        {player.rank !== null ? ` · #${player.rank}` : ''}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="button-row">
              <button
                className="button--primary"
                disabled={busy}
                onClick={() => submitPick(suggestions[0])}
              >
                Record pick
              </button>
              <button
                className="button--danger"
                disabled={busy || snapshot.picks.length === 0}
                onClick={() =>
                  void run('Removed the last pick.', () =>
                    apiFetch('/api/picks/undo', { method: 'POST' }),
                  )
                }
              >
                Undo last pick
              </button>
            </div>

            {notice && (
              <div className={`notice notice--${notice.kind === 'ok' ? 'ok' : 'error'}`}>
                {notice.message}
              </div>
            )}
          </div>

          <h2>Last 5 picks</h2>
          <div className="card">
            {snapshot.picks.length === 0 ? (
              <span className="muted">Nothing yet.</span>
            ) : (
              [...snapshot.picks]
                .reverse()
                .slice(0, 5)
                .map((pick) => (
                  <div className="row" key={pick.overall}>
                    <span>
                      <span className="muted">{pick.overall}.</span>{' '}
                      <strong>{pick.player.name}</strong>{' '}
                      <span className={`pos-tag pos-${pick.player.position}`}>
                        {pick.player.position}
                      </span>
                    </span>
                    <span className="muted">
                      {teamLabel(teamById(snapshot, pick.teamId))}
                      {pick.source === 'manual' ? ' · manual' : ''}
                    </span>
                  </div>
                ))
            )}
          </div>
        </>
      )}
    </div>
  );
}
