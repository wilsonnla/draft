/**
 * Preflight check. Run this FIRST, before caring about any of the UI:
 *
 *   npm run verify:espn
 *
 * It answers the only question that matters at the start — can this machine
 * actually read your league from ESPN? If this prints your real team names,
 * everything downstream is plumbing. If it fails, nothing else can work, and
 * the error message tells you which knob to turn.
 */
import { loadConfig } from '../src/server/config.js';
import { fetchLeague, EspnError } from '../src/server/espn/client.js';
import { parseLeague, parsePicks } from '../src/server/espn/parse.js';
import { loadPlayerCache } from '../src/server/espn/players.js';

async function main(): Promise<void> {
  const config = loadConfig();

  console.log(`League ${config.leagueId}, season ${config.season}`);
  console.log(
    config.swid && config.espnS2
      ? 'Auth: using SWID + espn_s2 cookies (private league)'
      : 'Auth: none set — assuming a public league',
  );
  console.log('');

  const raw = await fetchLeague({
    leagueId: config.leagueId,
    season: config.season,
    swid: config.swid,
    espnS2: config.espnS2,
  });

  const league = parseLeague(raw, config.season);
  const players = await loadPlayerCache();

  console.log(`League name:  ${league.leagueName}`);
  console.log(`Teams:        ${league.teams.length}`);
  console.log(`Rounds:       ${league.totalRounds}`);
  console.log(`Draft type:   ${league.snake ? 'snake' : 'linear'}`);
  console.log(
    `Pick timer:   ${
      league.timePerSelectionSec ? `${league.timePerSelectionSec}s` : 'not set'
    }`,
  );
  console.log(
    `Draft date:   ${
      league.draftDate ? new Date(league.draftDate).toLocaleString() : 'not scheduled'
    }`,
  );
  console.log(
    `Draft state:  ${
      league.draftComplete ? 'complete' : league.draftInProgress ? 'IN PROGRESS' : 'not started'
    }`,
  );
  console.log('');

  console.log('Teams:');
  for (const team of league.teams) {
    console.log(`  ${String(team.id).padStart(2)}  ${team.name}  —  ${team.owner}`);
  }
  console.log('');

  if (players.size === 0) {
    console.log('Player cache is empty. Run `npm run cache:players` to populate it.');
  } else {
    console.log(`Player cache: ${players.size} players loaded.`);
  }

  const picks = parsePicks(raw, players, Date.now(), league.teams.length);
  console.log(`Picks visible: ${picks.length}`);
  for (const pick of picks.slice(0, 5)) {
    const team = league.teams.find((t) => t.id === pick.teamId);
    console.log(
      `  ${String(pick.overall).padStart(3)}. ${pick.player.name} (${pick.player.position}) → ${
        team?.owner ?? `team ${pick.teamId}`
      }`,
    );
  }
  if (picks.length > 5) console.log(`  ... and ${picks.length - 5} more`);

  console.log('');
  console.log('✅ ESPN access verified.');

  if (picks.length === 0) {
    console.log('');
    console.log(
      'Note: no picks yet, which is expected before the draft. To confirm that picks',
    );
    console.log(
      'arrive LIVE, join an ESPN mock draft and re-run this while it is in progress —',
    );
    console.log('that is the one behaviour worth testing before draft night.');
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
