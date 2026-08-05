import { useEffect, useMemo, useRef } from 'react';
import type { DraftSnapshot } from '../../shared/types';
import { teamShort } from '../lib/format';

interface Props {
  snapshot: DraftSnapshot;
  highlighted: Set<number>;
}

/**
 * The whole draft as one table: teams across, rounds down.
 *
 * This is what people actually stare at, so it favours density over detail —
 * you should be able to see every roster taking shape at once and spot that
 * someone has four running backs without reading a word.
 */
export function RosterGrid({ snapshot, highlighted }: Props) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const currentRound = snapshot.onTheClock?.round ?? 1;
  const lastScrolledRound = useRef(0);

  const columns = useMemo(
    () =>
      snapshot.draftOrder
        .map((teamId) => snapshot.teams.find((team) => team.id === teamId))
        .filter((team): team is NonNullable<typeof team> => Boolean(team)),
    [snapshot.draftOrder, snapshot.teams],
  );

  // pick lookup: "teamId:round" -> pick
  const byTeamRound = useMemo(() => {
    const map = new Map<string, DraftSnapshot['picks'][number]>();
    for (const pick of snapshot.picks) map.set(`${pick.teamId}:${pick.round}`, pick);
    return map;
  }, [snapshot.picks]);

  // Follow the draft down the grid, but only when the round actually changes.
  // Scrolling on every pick would yank the view out from under anyone reading
  // an earlier round.
  useEffect(() => {
    if (currentRound === lastScrolledRound.current) return;
    lastScrolledRound.current = currentRound;

    const container = scrollRef.current;
    const row = container?.querySelector<HTMLElement>(`[data-round="${currentRound}"]`);
    if (!container || !row) return;

    const target = row.offsetTop - container.clientHeight / 2 + row.clientHeight / 2;
    container.scrollTo({
      top: Math.max(0, target),
      behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches
        ? 'auto'
        : 'smooth',
    });
  }, [currentRound]);

  if (columns.length === 0) {
    return (
      <div className="grid">
        <div className="feed__empty">
          Waiting for the league&rsquo;s draft order from ESPN&hellip;
        </div>
      </div>
    );
  }

  const rounds = Array.from({ length: snapshot.totalRounds }, (_, i) => i + 1);

  return (
    <div className="grid" ref={scrollRef}>
      <table className="grid__table">
        <thead>
          <tr>
            <th className="grid__corner" scope="col">
              <span className="sr-only">Round</span>
            </th>
            {columns.map((team) => (
              <th
                key={team.id}
                scope="col"
                className={`grid__team-head${
                  snapshot.onTheClock?.teamId === team.id ? ' grid__team-head--onclock' : ''
                }`}
                title={`${team.name} — ${team.owner}`}
              >
                {teamShort(team)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rounds.map((round) => (
            <tr key={round} data-round={round}>
              <th className="grid__round-head" scope="row">
                {round}
              </th>
              {columns.map((team) => {
                const pick = byTeamRound.get(`${team.id}:${round}`);

                if (!pick) {
                  const isNext =
                    snapshot.onTheClock?.teamId === team.id &&
                    snapshot.onTheClock.round === round;
                  return (
                    <td
                      key={team.id}
                      className={`cell cell--empty${isNext ? ' cell--onclock' : ''}`}
                    />
                  );
                }

                return (
                  <td
                    key={team.id}
                    className={`cell pos-${pick.player.position}${
                      highlighted.has(pick.overall) ? ' cell--new' : ''
                    }`}
                    title={`${pick.overall}. ${pick.player.name} (${pick.player.position})`}
                  >
                    <div className="cell__name">{pick.player.name}</div>
                    <div className="cell__pos">
                      {pick.player.position}
                      {pick.player.proTeam ? ` · ${pick.player.proTeam}` : ''}
                    </div>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
