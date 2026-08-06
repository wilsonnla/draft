import express, { type NextFunction, type Request, type Response } from 'express';
import { createServer } from 'node:http';
import { existsSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import { resolve } from 'node:path';
import { loadConfig } from './config.js';
import { fetchLeague, fetchPlayers, EspnError } from './espn/client.js';
import { parseLeague } from './espn/parse.js';
import {
  loadPlayerCache,
  parsePlayers,
  savePlayerCache,
  PlayerStore,
} from './espn/players.js';
import type { LeagueInfo } from './espn/parse.js';
import { DraftState } from './draft/state.js';
import { Poller } from './draft/poller.js';
import { Hub } from './ws/hub.js';
import type { Player } from '../shared/types.js';

const config = loadConfig();
const creds = {
  leagueId: config.leagueId,
  season: config.season,
  swid: config.swid,
  espnS2: config.espnS2,
};

/**
 * Fetches league metadata at boot, but never lets a failure stop the server.
 *
 * If ESPN is unreachable at startup we still come up with a placeholder league
 * so the admin view is reachable and manual mode is available. A server that
 * refuses to boot because a third-party API is down is useless precisely when
 * you need it most.
 */
async function bootstrapLeague(): Promise<LeagueInfo> {
  try {
    const raw = await fetchLeague(creds);
    const league = parseLeague(raw, config.season);
    console.log(
      `[boot] Loaded "${league.leagueName}" — ${league.teams.length} teams, ${league.totalRounds} rounds`,
    );
    return league;
  } catch (error) {
    const message = error instanceof EspnError ? error.message : String(error);
    console.error(`[boot] Could not load league from ESPN: ${message}`);
    console.error('[boot] Starting anyway — use /admin to run in manual mode.');
    return {
      leagueName: 'Fantasy League',
      season: config.season,
      teams: [],
      draftOrder: [],
      snake: true,
      totalRounds: 16,
      totalPicks: 0,
      timePerSelectionSec: null,
      draftDate: null,
      draftInProgress: false,
      draftComplete: false,
    };
  }
}

/**
 * Loads the player cache, fetching it from ESPN if it isn't on disk.
 *
 * The cache is gitignored, so a freshly deployed container starts without one
 * and every pick would render as a bare numeric id. Self-healing here means
 * deploying is just "push"; there's no remember-to-run-this step standing
 * between a new container and a working board.
 */
async function loadPlayers(): Promise<PlayerStore> {
  const cached = await loadPlayerCache();
  if (cached.size > 0) {
    console.log(`[boot] Player cache: ${cached.size} players`);
    return cached;
  }

  console.log('[boot] No player cache found — fetching from ESPN...');
  try {
    const players = parsePlayers(await fetchPlayers(creds));
    if (players.length === 0) throw new Error('ESPN returned no players');

    // Best-effort persist: a read-only filesystem shouldn't cost us the names
    // we already have in memory.
    await savePlayerCache(players).catch((error: unknown) => {
      console.warn(
        `[boot] Could not write the player cache: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    });

    console.log(`[boot] Fetched ${players.length} players`);
    return new PlayerStore(players);
  } catch (error) {
    console.warn(
      `[boot] Could not fetch players: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
    console.warn('[boot] Picks will show ids until `npm run cache:players` succeeds.');
    return new PlayerStore([]);
  }
}

/**
 * This machine's address on the local network, or null if it can't be found.
 *
 * Prefers a private-range IPv4, which is what a house wifi hands out. VPNs and
 * container bridges also show up here, so an address that isn't in a private
 * range is more likely to be a tunnel than the wifi and is skipped.
 */
function lanAddress(): string | null {
  const candidates: string[] = [];

  for (const addresses of Object.values(networkInterfaces())) {
    for (const address of addresses ?? []) {
      if (address.family !== 'IPv4' || address.internal) continue;
      const ip = address.address;
      if (
        ip.startsWith('192.168.') ||
        ip.startsWith('10.') ||
        /^172\.(1[6-9]|2\d|3[01])\./.test(ip)
      ) {
        candidates.push(ip);
      }
    }
  }

  // 192.168.x is the most likely home wifi range, so let it win over a
  // 10.x address that is more often a VPN or corporate network.
  candidates.sort((a, b) => Number(b.startsWith('192.168.')) - Number(a.startsWith('192.168.')));
  return candidates[0] ?? null;
}

async function main(): Promise<void> {
  const players = await loadPlayers();

  const league = await bootstrapLeague();
  const state = new DraftState(league);

  const app = express();
  app.use(express.json());

  const server = createServer(app);
  const hub = new Hub(server, state, config.passcode);

  const poller = new Poller(creds, state, players, {
    intervalMs: config.pollIntervalMs,
    onChange: (newPicks) => {
      for (const pick of newPicks) {
        console.log(
          `[pick] ${pick.overall}. ${pick.player.name} (${pick.player.position}) → team ${pick.teamId}`,
        );
      }
      hub.broadcast(newPicks);
    },
  });

  // --- Auth ---------------------------------------------------------------
  // The site lives at a public URL, so everything that exposes league data is
  // behind a shared passcode. Static assets are not — the bundle holds no
  // secrets, and gating them would only break caching.
  function requireKey(req: Request, res: Response, next: NextFunction): void {
    const provided =
      req.get('x-party-key') ??
      (typeof req.query.key === 'string' ? req.query.key : undefined);
    if (provided !== config.passcode) {
      res.status(401).json({ error: 'Bad or missing passcode.' });
      return;
    }
    next();
  }

  // Unauthenticated: platform health checks must not need the party passcode.
  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, picks: state.pickCount, clients: hub.clientCount });
  });

  // Lets the UI validate a passcode before storing it.
  app.post('/api/auth', (req, res) => {
    const body = req.body as { passcode?: unknown };
    res.json({ ok: body?.passcode === config.passcode });
  });

  app.get('/api/snapshot', requireKey, (_req, res) => {
    res.json(state.snapshot());
  });

  app.get('/api/players/search', requireKey, (req, res) => {
    const query = typeof req.query.q === 'string' ? req.query.q : '';
    res.json({ players: players.search(query, 12) });
  });

  app.get('/api/status', requireKey, (_req, res) => {
    res.json({
      mode: state.feedMode,
      polling: poller.isRunning,
      clients: hub.clientCount,
      playerCacheSize: players.size,
      pickCount: state.pickCount,
    });
  });

  // --- Manual fallback ----------------------------------------------------
  app.post('/api/picks/manual', requireKey, (req, res) => {
    const body = req.body as { teamId?: unknown; playerId?: unknown; playerName?: unknown };
    const teamId = Number(body.teamId);
    if (!Number.isFinite(teamId)) {
      res.status(400).json({ error: 'teamId is required.' });
      return;
    }

    let player: Player | null = null;
    if (typeof body.playerId === 'number' && players.has(body.playerId)) {
      player = players.get(body.playerId);
    } else if (typeof body.playerName === 'string' && body.playerName.trim()) {
      const name = body.playerName.trim();
      const [match] = players.search(name, 1);
      // Free-text entry has to work even for a player missing from the cache —
      // on draft night "the name isn't in my list" cannot be a dead end.
      player = match ?? {
        id: -Date.now(),
        name,
        position: 'UNKNOWN',
        proTeam: '',
        rank: null,
      };
      if (!match) players.upsert(player);
    }

    if (!player) {
      res.status(400).json({ error: 'Provide playerId or playerName.' });
      return;
    }

    const pick = state.addManualPick(teamId, player, Date.now());
    console.log(`[pick] MANUAL ${pick.overall}. ${pick.player.name} → team ${pick.teamId}`);
    hub.broadcast([pick]);
    res.json({ ok: true, pick });
  });

  app.post('/api/picks/undo', requireKey, (_req, res) => {
    const removed = state.undoLastPick();
    hub.broadcast([]);
    res.json({ ok: true, removed });
  });

  app.post('/api/mode', requireKey, (req, res) => {
    const body = req.body as { mode?: unknown };
    if (body.mode !== 'espn' && body.mode !== 'manual') {
      res.status(400).json({ error: 'mode must be "espn" or "manual".' });
      return;
    }

    state.setMode(body.mode);
    // In manual mode we stop polling entirely: ESPN would otherwise keep
    // re-adding picks and fight the person typing them in.
    if (body.mode === 'manual') poller.stop();
    else poller.start();

    console.log(`[mode] switched to ${body.mode}`);
    hub.broadcast([]);
    res.json({ ok: true, mode: body.mode });
  });

  app.post('/api/poll', requireKey, async (_req, res) => {
    await poller.pollNow();
    hub.broadcast([]);
    res.json({ ok: true });
  });

  // --- Static site --------------------------------------------------------
  const webRoot = resolve(process.cwd(), 'dist/web');
  if (existsSync(webRoot)) {
    app.use(express.static(webRoot));
    // SPA fallback so /board, /phone and /admin deep-link correctly.
    app.get('*', (_req, res) => {
      res.sendFile(resolve(webRoot, 'index.html'));
    });
  } else {
    console.warn('[boot] No dist/web build found — run `npm run dev:web` or `npm run build`.');
  }

  server.listen(config.port, () => {
    // The host laptop's address on the party wifi. `localhost` is no use to a
    // guest holding a phone, and reading it off `ifconfig` mid-party is not a
    // thing anyone wants to be doing.
    const host = lanAddress() ?? 'localhost';
    const base = `http://${host}:${config.port}`;

    console.log(`[boot] War room listening on ${base}`);
    console.log(`[boot] Board:  ${base}/board?key=${config.passcode}`);
    console.log(`[boot] Phone:  ${base}/phone?key=${config.passcode}`);
    console.log(`[boot] Admin:  ${base}/admin?key=${config.passcode}`);
    if (host === 'localhost') {
      console.log('[boot] Could not work out this machine\'s wifi address — guests');
      console.log('[boot] will need it in place of "localhost".');
    }
  });

  poller.start();

  const shutdown = (): void => {
    console.log('\n[shutdown] closing...');
    poller.stop();
    hub.close();
    server.close(() => process.exit(0));
    // Don't let a lingering keep-alive socket block the exit forever.
    setTimeout(() => process.exit(0), 3000).unref();
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((error: unknown) => {
  console.error('[fatal]', error instanceof Error ? error.message : error);
  process.exit(1);
});
