/**
 * Downloads player metadata once and caches it to data/players.json.
 *
 *   npm run cache:players
 *
 * Draft picks come back from ESPN as bare numeric player ids, so without this
 * the board would show "Player 4362628" instead of a name. Run it any time in
 * the week before the draft — and once more the day of, to pick up rookies and
 * late roster moves.
 */
import { loadConfig } from '../src/server/config.js';
import { fetchPlayers, EspnError } from '../src/server/espn/client.js';
import { parsePlayers, savePlayerCache, PLAYER_CACHE_PATH } from '../src/server/espn/players.js';

async function main(): Promise<void> {
  const config = loadConfig();

  console.log('Fetching player list from ESPN...');
  const raw = await fetchPlayers({
    leagueId: config.leagueId,
    season: config.season,
    swid: config.swid,
    espnS2: config.espnS2,
  });

  const players = parsePlayers(raw);
  if (players.length === 0) {
    throw new Error(
      'ESPN returned zero players. The x-fantasy-filter shape may have changed, or the season may not have player data yet.',
    );
  }

  await savePlayerCache(players);

  const ranked = players.filter((p) => p.rank !== null).length;
  console.log(`✅ Cached ${players.length} players (${ranked} ranked) to ${PLAYER_CACHE_PATH}`);

  const top = players
    .filter((p) => p.rank !== null)
    .sort((a, b) => (a.rank ?? 0) - (b.rank ?? 0))
    .slice(0, 5);
  if (top.length > 0) {
    console.log('');
    console.log('Top ranked players (sanity check):');
    for (const p of top) {
      console.log(`  ${String(p.rank).padStart(3)}. ${p.name} (${p.position} — ${p.proTeam})`);
    }
  }
}

main().catch((error: unknown) => {
  console.error('');
  if (error instanceof EspnError) {
    console.error(`❌ ${error.message}`);
  } else {
    console.error('❌', error instanceof Error ? error.message : error);
  }
  process.exitCode = 1;
});
