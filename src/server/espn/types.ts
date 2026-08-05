/**
 * Shapes of the ESPN Fantasy v3 responses we actually read.
 *
 * This API is undocumented and ESPN changes it without notice, so every field
 * here is optional and every consumer is expected to cope with it being absent.
 * The rule throughout this file: parse defensively, never throw on a missing
 * field, and let the app degrade (an unknown player name) rather than crash
 * (a dead board in the middle of the party).
 */

export interface EspnRawPick {
  overallPickNumber?: number;
  roundId?: number;
  roundPickNumber?: number;
  teamId?: number;
  playerId?: number;
  keeper?: boolean;
  autoDraftTypeId?: number;
}

export interface EspnDraftDetail {
  drafted?: boolean;
  inProgress?: boolean;
  picks?: EspnRawPick[];
}

export interface EspnRawTeam {
  id?: number;
  abbrev?: string;
  /** Present on modern responses. */
  name?: string;
  /** Older responses split the name in two. */
  location?: string;
  nickname?: string;
  logo?: string;
  owners?: string[];
}

export interface EspnRawMember {
  id?: string;
  displayName?: string;
  firstName?: string;
  lastName?: string;
}

export interface EspnDraftSettings {
  /** "SNAKE" | "LINEAR" | "AUCTION" */
  type?: string;
  /** Scheduled draft start, ms epoch. */
  date?: number;
  /** Seconds allowed per pick. */
  timePerSelection?: number;
  /** Team ids in round-1 order. */
  pickOrder?: number[];
}

export interface EspnSettings {
  name?: string;
  size?: number;
  draftSettings?: EspnDraftSettings;
  rosterSettings?: {
    /** Map of lineup slot id -> count. Summed to get roster size. */
    lineupSlotCounts?: Record<string, number>;
  };
}

/** Combined response for `?view=mDraftDetail&view=mTeam&view=mSettings`. */
export interface EspnLeagueResponse {
  id?: number;
  seasonId?: number;
  draftDetail?: EspnDraftDetail;
  teams?: EspnRawTeam[];
  members?: EspnRawMember[];
  settings?: EspnSettings;
}

export interface EspnRawPlayerEntry {
  player?: {
    id?: number;
    fullName?: string;
    defaultPositionId?: number;
    proTeamId?: number;
    draftRanksByRankType?: Record<string, { rank?: number } | undefined>;
  };
}

export interface EspnPlayersResponse {
  players?: EspnRawPlayerEntry[];
}
