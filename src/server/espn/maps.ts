import type { Position } from '../../shared/types.js';

/** ESPN `defaultPositionId` -> our position enum. IDP slots fall through to UNKNOWN. */
const POSITION_BY_ID: Record<number, Position> = {
  1: 'QB',
  2: 'RB',
  3: 'WR',
  4: 'TE',
  5: 'K',
  16: 'DST',
};

export function positionFromId(id: number | undefined): Position {
  if (id === undefined) return 'UNKNOWN';
  return POSITION_BY_ID[id] ?? 'UNKNOWN';
}

/** ESPN `proTeamId` -> NFL abbreviation. 0 means free agent / unrostered. */
const PRO_TEAM_BY_ID: Record<number, string> = {
  0: 'FA',
  1: 'ATL',
  2: 'BUF',
  3: 'CHI',
  4: 'CIN',
  5: 'CLE',
  6: 'DAL',
  7: 'DEN',
  8: 'DET',
  9: 'GB',
  10: 'TEN',
  11: 'IND',
  12: 'KC',
  13: 'LV',
  14: 'LAR',
  15: 'MIA',
  16: 'MIN',
  17: 'NE',
  18: 'NO',
  19: 'NYG',
  20: 'NYJ',
  21: 'PHI',
  22: 'ARI',
  23: 'PIT',
  24: 'LAC',
  25: 'SF',
  26: 'SEA',
  27: 'TB',
  28: 'WSH',
  29: 'CAR',
  30: 'JAX',
  33: 'BAL',
  34: 'HOU',
};

export function proTeamFromId(id: number | undefined): string {
  if (id === undefined) return '';
  return PRO_TEAM_BY_ID[id] ?? '';
}
