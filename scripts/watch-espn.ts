/**
 * Answers the one question the whole design rests on: does ESPN's draft
 * endpoint actually update *during* a draft?
 *
 *   npm run watch:espn
 *
 * Everything else has been rehearsed. This has not, because it cannot be —
 * it needs a real draft happening. The way to find out before Saturday:
 *
 *   1. Open ESPN and join a mock draft (Fantasy Football > Mock Draft Lobby).
 *      Any league works; it does not have to be ours.
 *   2. Set LEAGUE_ID to that mock league's id, or leave it alone and watch our
 *      own league during the real thing.
 *   3. Start this, and draft.
 *
 * It prints a line every time a pick appears, with the gap since the previous
 * one, and a verdict when you stop it with Ctrl-C. If picks show up here
 * within a few seconds of you making them in ESPN's UI, auto-follow works. If
 * they never show up, the poller cannot work and `/admin` manual mode is the
 * plan — worth knowing on Thursday rather than Saturday.
 */
import { loadConfig } from '../src/server/config.js';
import { fetchLeague, EspnError } from '../src/server/espn/client.js';
import { parseLeague, parsePicks } from '../src/server/espn/parse.js';
import { loadPlayerCache } from '../src/server/espn/players.js';

const config = loadConfig();
const intervalMs = Math.max(1000, config.pollIntervalMs);

interface Sighting {
  overall: number;
  at: number;
}

const started = Date.now();
const sightings: Sighting[] = [];
let lastCount = 0;
let polls = 0;
let failures = 0;
let sawInProgress = false;
/**
 * Picks already on the board when we started watching. They say nothing about
 * whether ESPN updates live — counting them would answer "yes" even for a
 * finished draft, which is precisely the false positive this script exists to
 * avoid. The first poll establishes a baseline; only what arrives after it
 * counts as evidence.
 */
let baseline: number | null = null;

function clock(at: number): string {
  return new Date(at).toLocaleTimeString();
}

function gap(ms: number): string {
  return ms < 1000 ? `${ms}ms` : `${(ms / 1000).toFixed(1)}s`;
}

async function poll(): Promise<void> {
  polls += 1;

  let raw;
  try {
    raw = await fetchLeague({
      leagueId: config.leagueId,
      season: config.season,
      swid: config.swid,
      espnS2: config.espnS2,
    });
  } catch (error) {
    failures += 1;
    const message = error instanceof EspnError ? error.message : String(error);
    console.log(`${clock(Date.now())}  ⚠️  fetch failed: ${message}`);
    return;
  }

  const league = parseLeague(raw, config.season);
  const players = await loadPlayerCache();
  const picks = parsePicks(raw, players, Date.now(), league.teams.length);

  if (league.draftInProgress && !sawInProgress) {
    sawInProgress = true;
    console.log(`${clock(Date.now())}  ▶️  ESPN now reports the draft IN PROGRESS`);
  }

  if (baseline === null) {
    baseline = picks.length;
    lastCount = picks.length;
    console.log(
      picks.length === 0
        ? `${clock(Date.now())}  ·  board is empty — watching for the first pick`
        : `${clock(Date.now())}  ·  ${picks.length} picks already on the board (baseline, not counted)`,
    );
    return;
  }

  if (picks.length > lastCount) {
    const now = Date.now();
    const previous = sightings[sightings.length - 1]?.at ?? started;
    const arrived = picks.slice(lastCount);
    // Several picks can land in one poll. They share a timestamp, so the gap
    // describes the batch, not each pick within it.
    const together = arrived.length > 1 ? ` [${arrived.length} in one poll]` : '';

    for (const pick of arrived) {
      sightings.push({ overall: pick.overall, at: now });
      const team = league.teams.find((t) => t.id === pick.teamId);
      console.log(
        `${clock(now)}  ✅  pick ${pick.overall}: ${pick.player.name} → ${
          team?.owner ?? `team ${pick.teamId}`
        }   (+${gap(now - previous)})${together}`,
      );
    }
    lastCount = picks.length;
    return;
  }

  // A quiet heartbeat, so a silent terminal is distinguishable from a hung one.
  if (polls % 10 === 0) {
    console.log(
      `${clock(Date.now())}  …  still watching — ${picks.length} pick${
        picks.length === 1 ? '' : 's'
      } visible, ${polls} polls`,
    );
  }
}

function verdict(): void {
  const elapsed = Date.now() - started;
  console.log('');
  console.log('─'.repeat(66));
  console.log(
    `Watched for ${Math.round(elapsed / 1000)}s · ${polls} polls · ${failures} failed`,
  );

  if (sightings.length === 0) {
    console.log('');
    console.log(
      `❌ No new picks appeared${baseline ? ` (${baseline} were already there)` : ''}.`,
    );
    console.log('');
    console.log('If a draft really was running and picks were made while this watched,');
    console.log('ESPN is not exposing them live and auto-follow will not work. Plan on');
    console.log('manual mode: open /admin, enter each pick as it is announced, and');
    console.log('practise it once before Saturday. The board looks identical either way.');
    process.exitCode = 1;
    return;
  }

  const gaps: number[] = [];
  for (let i = 1; i < sightings.length; i++) {
    gaps.push((sightings[i]?.at ?? 0) - (sightings[i - 1]?.at ?? 0));
  }
  // Picks landing in the same poll have a 0ms gap and say nothing about
  // latency, so only spaced-out sightings inform the answer.
  const spaced = gaps.filter((g) => g > 0);
  const worst = spaced.length > 0 ? Math.max(...spaced) : 0;

  console.log(`✅ ${sightings.length} picks appeared live, while watching.`);
  if (worst > 0) {
    console.log(`   Longest gap between picks landing: ${gap(worst)}.`);
    console.log(
      `   That includes human thinking time, so treat it as an upper bound on lag.`,
    );
  }
  console.log('');
  console.log('Auto-follow works. The board will keep up on its own.');
}

console.log(`Watching league ${config.leagueId}, season ${config.season}`);
console.log(`Polling every ${gap(intervalMs)}. Ctrl-C to stop and see the verdict.`);
console.log('─'.repeat(66));

const timer = setInterval(() => {
  void poll();
}, intervalMs);
void poll();

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    clearInterval(timer);
    verdict();
    process.exit(process.exitCode ?? 0);
  });
}
