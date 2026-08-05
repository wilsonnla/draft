import type { EspnLeagueResponse, EspnPlayersResponse } from './types.js';

/**
 * ESPN's read endpoint, overridable so the replay harness can point the whole
 * app at a local mock. Being able to exercise the real poll loop against
 * scripted data is what makes it possible to rehearse a draft without waiting
 * for one to happen.
 */
const BASE =
  process.env.ESPN_BASE_URL ??
  'https://lm-api-reads.fantasy.espn.com/apis/v3/games/ffl/seasons';

export interface EspnCredentials {
  leagueId: string;
  season: number;
  /** Empty for public leagues. */
  swid: string;
  /** Empty for public leagues. */
  espnS2: string;
}

export class EspnError extends Error {
  constructor(
    message: string,
    readonly status: number | null,
    /** True when retrying later has a real chance of succeeding. */
    readonly retryable: boolean,
  ) {
    super(message);
    this.name = 'EspnError';
  }
}

function cookieHeader(creds: EspnCredentials): Record<string, string> {
  if (!creds.swid || !creds.espnS2) return {};
  return { Cookie: `SWID=${creds.swid}; espn_s2=${creds.espnS2}` };
}

function leagueUrl(creds: EspnCredentials, views: string[]): string {
  const params = views.map((v) => `view=${encodeURIComponent(v)}`).join('&');
  return `${BASE}/${creds.season}/segments/0/leagues/${creds.leagueId}?${params}`;
}

async function espnFetch<T>(
  url: string,
  creds: EspnCredentials,
  extraHeaders: Record<string, string> = {},
  timeoutMs = 10_000,
): Promise<T> {
  // A hung request is worse than a failed one: without a timeout a stalled
  // socket would silently freeze the poll loop and the board would go quiet
  // with no error to show.
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  let response: Response;
  try {
    response = await fetch(url, {
      headers: {
        Accept: 'application/json',
        // ESPN serves a bot-check page to requests without a browser-ish UA.
        'User-Agent':
          'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36',
        ...cookieHeader(creds),
        ...extraHeaders,
      },
      signal: controller.signal,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    // Network-level failures (DNS, reset, abort) are exactly the transient
    // kind worth retrying.
    throw new EspnError(`Network error reaching ESPN: ${message}`, null, true);
  } finally {
    clearTimeout(timer);
  }

  if (!response.ok) {
    const retryable = response.status === 429 || response.status >= 500;
    let hint = '';
    if (response.status === 401 || response.status === 403) {
      hint =
        ' — ESPN rejected the credentials. Your espn_s2/SWID cookies have likely expired; grab fresh ones from your browser.';
    } else if (response.status === 404) {
      hint =
        ' — league not found for this season. Check LEAGUE_ID and SEASON.';
    }
    throw new EspnError(
      `ESPN returned ${response.status} ${response.statusText}${hint}`,
      response.status,
      retryable,
    );
  }

  try {
    return (await response.json()) as T;
  } catch {
    // A 200 that is not JSON almost always means an interstitial/bot page.
    throw new EspnError('ESPN returned a non-JSON response.', response.status, true);
  }
}

/**
 * The hot path: everything the board needs, in one request.
 *
 * Bundling the views means one round trip per poll no matter how many people
 * have the board open, which keeps us comfortably polite to ESPN's servers
 * across a three-hour draft.
 */
export function fetchLeague(creds: EspnCredentials): Promise<EspnLeagueResponse> {
  return espnFetch<EspnLeagueResponse>(
    leagueUrl(creds, ['mDraftDetail', 'mTeam', 'mSettings']),
    creds,
  );
}

/**
 * Full player metadata. Called once before draft night and cached to disk —
 * it is a large response and the data barely moves, so pulling it live during
 * the draft would be pure downside.
 */
export function fetchPlayers(
  creds: EspnCredentials,
  limit = 1200,
): Promise<EspnPlayersResponse> {
  const url = `${BASE}/${creds.season}/segments/0/leagues/${creds.leagueId}?view=kona_player_info`;
  const filter = {
    players: {
      limit,
      sortDraftRanks: {
        sortPriority: 100,
        sortAsc: true,
        value: 'PPR',
      },
    },
  };
  return espnFetch<EspnPlayersResponse>(url, creds, {
    'x-fantasy-filter': JSON.stringify(filter),
  });
}
