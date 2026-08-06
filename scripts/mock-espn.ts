/**
 * A fake ESPN, for rehearsing draft night without a draft.
 *
 *   npx tsx scripts/mock-espn.ts            # a pick every 4s
 *   npx tsx scripts/mock-espn.ts --speed 20 # 20x faster
 *
 * Then in another terminal point the app at it:
 *
 *   ESPN_BASE_URL=http://localhost:3100/apis/v3/games/ffl/seasons npm run dev
 *
 * This exercises the real poll loop, the real diffing, the real WebSocket
 * fanout and the real board — only the upstream data is synthetic. It is the
 * cheapest way to answer "does the board actually work when picks arrive?"
 * and to practise the manual-mode switch before it matters.
 *
 * It can also misbehave on purpose, which is the part worth rehearsing:
 *
 *   --fail-after 20   start returning 500s after 20 picks
 *   --stall-after 15  stop adding picks after 15 (feed goes stale)
 *   --no-pick-order   report an empty pickOrder, as ESPN does for a draft it
 *                     has not scheduled, forcing the order to be recovered
 *                     from the round-1 slots
 *
 * To rehearse our actual league, match its shape:
 *
 *   npx tsx scripts/mock-espn.ts --teams 6 --rounds 21 --speed 6
 */
import { createServer } from 'node:http';

interface Args {
  port: number;
  teams: number;
  rounds: number;
  intervalMs: number;
  failAfter: number | null;
  stallAfter: number | null;
  noPickOrder: boolean;
}

function parseArgs(argv: string[]): Args {
  const get = (flag: string): string | undefined => {
    const index = argv.indexOf(flag);
    return index >= 0 ? argv[index + 1] : undefined;
  };
  const speed = Number(get('--speed') ?? 1);

  return {
    port: Number(get('--port') ?? 3100),
    teams: Number(get('--teams') ?? 12),
    rounds: Number(get('--rounds') ?? 16),
    intervalMs: Math.max(50, Math.round(4000 / (Number.isFinite(speed) ? speed : 1))),
    failAfter: get('--fail-after') ? Number(get('--fail-after')) : null,
    stallAfter: get('--stall-after') ? Number(get('--stall-after')) : null,
    noPickOrder: argv.includes('--no-pick-order'),
  };
}

const args = parseArgs(process.argv.slice(2));

const MANAGERS = [
  'Alex', 'Priya', 'Sam', 'Jordan', 'Casey', 'Riley',
  'Devon', 'Morgan', 'Taylor', 'Quinn', 'Avery', 'Reese',
];

const POSITION_IDS = [1, 2, 3, 4, 5, 16];

/**
 * Name parts sized like real ones — the longest combination here is as long as
 * "Marquez Valdes-Scantling", the widest name in our actual player cache. A
 * mock full of "Player 7" would make the board look like it fits when the real
 * thing overflows.
 */
const FIRST_NAMES = [
  'Ja', 'Amon', 'Marquez', 'Christian', 'Bijan', 'Breece', 'De', 'Tee',
  'Rashee', 'Garrett', 'Puka', 'Jonathon', 'Kenneth', 'Brandon', 'Tyreek',
];
const LAST_NAMES = [
  'Marr', 'Ra St. Brown', 'Valdes-Scantling', 'McCaffrey', 'Robinson',
  'Hall', 'Von Achane', 'Higgins', 'Rice', 'Wilson', 'Nacua', 'Brooks',
  'Walker III', 'Aiyuk', 'Hill',
];

function playerName(id: number): string {
  const first = FIRST_NAMES[Math.floor(seeded(id * 7) * FIRST_NAMES.length)] ?? 'Alex';
  const last = LAST_NAMES[Math.floor(seeded(id * 13) * LAST_NAMES.length)] ?? 'Smith';
  return `${first} ${last}`;
}

const teams = Array.from({ length: args.teams }, (_, i) => ({
  id: i + 1,
  abbrev: `T${i + 1}`,
  name: `${MANAGERS[i % MANAGERS.length]}'s Squad`,
  logo: '',
  owners: [`{MEMBER-${i + 1}}`],
}));

const members = teams.map((team, i) => ({
  id: `{MEMBER-${i + 1}}`,
  displayName: MANAGERS[i % MANAGERS.length] ?? `Manager ${i + 1}`,
}));

const totalPicks = args.teams * args.rounds;

/** Deterministic pseudo-random so every rehearsal replays identically. */
function seeded(n: number): number {
  const x = Math.sin(n * 12.9898) * 43758.5453;
  return x - Math.floor(x);
}

/**
 * A draft order that is deliberately not team-id order.
 *
 * Real leagues randomise their order (ours is 6,3,5,1,4,2), so a mock that
 * drafts in id order would let an order bug pass unnoticed — team-id order is
 * exactly what the code falls back to when it cannot work out the truth.
 */
const draftOrder = teams
  .map((team, i) => ({ id: team.id, key: seeded(i + 101) }))
  .sort((a, b) => a.key - b.key)
  .map((entry) => entry.id);

function teamForOverall(overall: number): number {
  const round = Math.floor((overall - 1) / args.teams) + 1;
  const slot = ((overall - 1) % args.teams) + 1;
  const index = round % 2 === 0 ? args.teams - slot : slot - 1;
  return draftOrder[index] ?? 1;
}

/**
 * Every slot in the draft, pre-created — which is what ESPN actually does once
 * a draft order exists. Unused slots carry `playerId: -1` and are filled in as
 * picks happen. The mock emitted only completed picks until we saw a real
 * league return 126 empty slots for an undrafted league; reproducing that here
 * is the difference between a rehearsal that proves something and one that
 * agrees with us.
 */
const picks = Array.from({ length: totalPicks }, (_, i) => {
  const overall = i + 1;
  return {
    overallPickNumber: overall,
    roundId: Math.floor((overall - 1) / args.teams) + 1,
    roundPickNumber: ((overall - 1) % args.teams) + 1,
    teamId: teamForOverall(overall),
    playerId: -1,
  };
});

let made = 0;
let started = Date.now();

function addPick(): void {
  const slot = picks[made];
  if (!slot) return;
  // Player ids drift away from pick order so reach/steal verdicts fire.
  slot.playerId = Math.max(1, Math.round((made + 1) + (seeded(made + 1) - 0.5) * 40));
  made += 1;
}

setInterval(() => {
  if (args.stallAfter !== null && made >= args.stallAfter) return;
  addPick();
  if (made % 12 === 0) {
    console.log(`[mock] ${made}/${totalPicks} picks`);
  }
}, args.intervalMs);

const server = createServer((req, res) => {
  const url = new URL(req.url ?? '/', 'http://localhost');

  if (url.pathname.endsWith('/players') || url.searchParams.has('view')) {
    // kona_player_info: synthesise a player pool matching the ids we hand out.
    if (req.headers['x-fantasy-filter']) {
      const players = Array.from({ length: totalPicks + 60 }, (_, i) => ({
        player: {
          id: i + 1,
          fullName: playerName(i + 1),
          defaultPositionId: POSITION_IDS[Math.floor(seeded(i + 1) * POSITION_IDS.length)] ?? 2,
          proTeamId: (i % 32) + 1,
          draftRanksByRankType: { PPR: { rank: i + 1 } },
        },
      }));
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ players }));
      return;
    }

    if (args.failAfter !== null && made >= args.failAfter) {
      console.log('[mock] returning 500 (simulated ESPN outage)');
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'simulated outage' }));
      return;
    }

    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(
      JSON.stringify({
        id: 1234567,
        seasonId: 2026,
        draftDetail: {
          drafted: made >= totalPicks,
          inProgress: made > 0 && made < totalPicks,
          picks,
        },
        teams,
        members,
        settings: {
          name: 'Mock Rehearsal League',
          size: args.teams,
          draftSettings: {
            type: 'SNAKE',
            date: started,
            timePerSelection: 90,
            pickOrder: args.noPickOrder ? [] : draftOrder,
          },
          rosterSettings: {
            lineupSlotCounts: { '0': 1, '2': 2, '4': 2, '6': 1, '17': 1, '16': 1, '20': args.rounds - 8 },
          },
        },
      }),
    );
    return;
  }

  res.writeHead(404).end();
});

server.listen(args.port, () => {
  console.log(`[mock] Fake ESPN on http://localhost:${args.port}`);
  console.log(`[mock] ${args.teams} teams, ${args.rounds} rounds, a pick every ${args.intervalMs}ms`);
  if (args.failAfter !== null) console.log(`[mock] will start failing after ${args.failAfter} picks`);
  if (args.stallAfter !== null) console.log(`[mock] will stall after ${args.stallAfter} picks`);
  console.log('');
  console.log('Point the app at it with:');
  console.log(`  ESPN_BASE_URL=http://localhost:${args.port}/apis/v3/games/ffl/seasons npm run dev`);
  started = Date.now();
});
