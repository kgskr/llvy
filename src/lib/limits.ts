/**
 * Central security limits and ingestion budgets.
 *
 * Exported as defaults and accepted as injectable parameters by the enforcing
 * modules (login throttle, .rofl parser, ingest) so tests can drive small
 * budgets without building huge fixtures. No secrets here — safe to import
 * from tests and edge code.
 */

/** Failed-login throttling per Vercel-normalized client IP. */
export type LoginThrottleLimits = {
  perClientAttempts: number;
  windowMs: number;
};

export const LOGIN_THROTTLE_LIMITS: LoginThrottleLimits = {
  perClientAttempts: 10,
  windowMs: 60_000,
};

/** Shared daily reservation budget for this small club. */
export const UPLOAD_BUDGET = {
  perAccount: 60,
  global: 200,
  windowMs: 24 * 60 * 60 * 1000,
} as const;

/**
 * Budgets applied to replay metadata during parsing and ingestion. These bound
 * parser CPU, transaction row counts, and JSONB storage independently of the
 * raw file-size cap (a small file can still carry a huge statsJson fanout).
 */
export type ReplayIngestLimits = {
  /** Supported MVP game shape is a normal custom game: at most 10 players. */
  maxParticipants: number;
  /** Whole decoded metadata JSON section of the .rofl. */
  maxMetadataBytes: number;
  /** The nested statsJson string (dominates metadata size in real replays). */
  maxStatsJsonBytes: number;
  /** One participant's serialized stats object. */
  maxParticipantJsonBytes: number;
  /** Nesting depth allowed inside one participant's stats object. */
  maxParticipantDepth: number;
  /** Longest string value retained in bounded diagnostic raw stats. */
  maxRawValueChars: number;
};

// Real 10-player replays carry ~40KB of statsJson with flat (depth-1)
// participant objects; each cap leaves generous headroom over that.
export const REPLAY_INGEST_LIMITS: ReplayIngestLimits = {
  maxParticipants: 10,
  maxMetadataBytes: 4 * 1024 * 1024,
  maxStatsJsonBytes: 256 * 1024,
  maxParticipantJsonBytes: 32 * 1024,
  maxParticipantDepth: 4,
  maxRawValueChars: 256,
};

/** Fixed ceiling for indexed identity text, independent of parser test budgets.
 * The legacy game-name/tag-line composite is at most 1,024 bytes; the PUUID
 * key is at most 512, leaving ample room for PostgreSQL B-tree tuple overhead.
 */
export const MAX_REPLAY_IDENTITY_BYTES = 512;

/** Fixed limits for normalized columns, independent of diagnostic JSON caps. */
export const MAX_REPLAY_GAME_VERSION_BYTES = 256;
export const MAX_REPLAY_CHAMPION_BYTES = 256;
// Accommodates every filename allowed by the desktop 255-code-unit contract.
export const MAX_REPLAY_FILENAME_BYTES = 1024;

/** Upload size cap shared by the Blob token route and the process route. */
export const MAX_UPLOAD_BYTES = 64 * 1024 * 1024;

/**
 * A pending-upload binding must be consumed (processed) within this window;
 * afterwards /api/process rejects it and the row is swept opportunistically.
 */
export const PENDING_UPLOAD_TTL_MS = 30 * 60 * 1000;
