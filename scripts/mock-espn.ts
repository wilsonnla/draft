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
 */
import { createServer } from 'node:http';

interface Args {
  port: number;
  teams: number;
  rounds: number;
  intervalMs: number;
  failAfter: number | null;
  stallAfter: number | null;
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
  };
}

const args = parseArgs(process.argv.slice(2));

const MANAGERS = [
  'Alex', 'Priya', 'Sam', 'Jordan', 'Casey', 'Riley',
  'Devon', 'Morgan', 'Taylor', 'Quinn', 'Avery', 'Reese',
];

const POSITION_IDS = [1, 2, 3, 4, 5, 16];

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

function teamForOverall(overall: number): number {
  const round = Math.floor((overall - 1) / args.teams) + 1;
  const slot = ((overall - 1) % args.teams) + 1;
  const index = round % 2 === 0 ? args.teams - slot : slot - 1;
  return teams[index]?.id ?? 1;
}

const picks: Array<Record<string, number>> = [];
let started = Date.now();

function addPick(): void {
  const overall = picks.length + 1;
  if (overall > totalPicks) return;

  picks.push({
    overallPickNumber: overall,
    roundId: Math.floor((overall - 1) / args.teams) + 1,
    roundPickNumber: ((overall - 1) % args.teams) + 1,
    teamId: teamForOverall(overall),
    // Player ids drift away from pick order so reach/steal verdicts fire.
    playerId: Math.max(1, Math.round(overall + (seeded(overall) - 0.5) * 40)),
  });
}

setInterval(() => {
  if (args.stallAfter !== null && picks.length >= args.stallAfter) return;
  addPick();
  if (picks.length % 12 === 0) {
    console.log(`[mock] ${picks.length}/${totalPicks} picks`);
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
          fullName: `Player ${i + 1}`,
          defaultPositionId: POSITION_IDS[Math.floor(seeded(i + 1) * POSITION_IDS.length)] ?? 2,
          proTeamId: (i % 32) + 1,
          draftRanksByRankType: { PPR: { rank: i + 1 } },
        },
      }));
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ players }));
      return;
    }

    if (args.failAfter !== null && picks.length >= args.failAfter) {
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
          drafted: picks.length >= totalPicks,
          inProgress: picks.length > 0 && picks.length < totalPicks,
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
            pickOrder: teams.map((t) => t.id),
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
