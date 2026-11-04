import { relations, sql } from "drizzle-orm";
import type { TournamentReplayContext } from "@/lib/tournament-replay-input";
import {
  bigint,
  boolean,
  check,
  date,
  index,
  integer,
  jsonb,
  pgTable,
  pgSequence,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

// Circular current-roster/captain foreign keys and deferred cardinality checks
// are installed by the tournament migration after these tables are created.
export const tournaments = pgTable(
  "tournaments",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    name: text("name").notNull(),
    startsOn: date("starts_on").notNull(),
    endsOn: date("ends_on"),
    status: text("status").notNull().default("preparing"),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    check(
      "tournaments_name_check",
      sql`char_length(${t.name}) between 1 and 100 and btrim(${t.name}) <> ''`,
    ),
    check(
      "tournaments_dates_check",
      sql`${t.endsOn} is null or ${t.endsOn} >= ${t.startsOn}`,
    ),
    check(
      "tournaments_status_check",
      sql`${t.status} in ('preparing', 'ongoing', 'completed', 'cancelled')`,
    ),
    index("tournaments_list_idx").on(
      t.archivedAt,
      t.startsOn.desc(),
      t.id.desc(),
    ),
  ],
);

export const tournamentTeams = pgTable(
  "tournament_teams",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tournamentId: uuid("tournament_id")
      .notNull()
      .references(() => tournaments.id, { onDelete: "restrict" }),
    name: text("name").notNull(),
    currentRosterId: uuid("current_roster_id").notNull(),
    revision: integer("revision").notNull().default(1),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    unique("tournament_teams_id_tournament_key").on(t.id, t.tournamentId),
    check(
      "tournament_teams_name_check",
      sql`char_length(${t.name}) between 1 and 100 and btrim(${t.name}) <> ''`,
    ),
    check("tournament_teams_revision_check", sql`${t.revision} > 0`),
    index("tournament_teams_list_idx").on(
      t.tournamentId,
      t.archivedAt,
      t.createdAt,
      t.id,
    ),
  ],
);

export const tournamentTeamRosters = pgTable(
  "tournament_team_rosters",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    teamId: uuid("team_id")
      .notNull()
      .references(() => tournamentTeams.id, { onDelete: "restrict" }),
    version: integer("version").notNull(),
    captainPosition: text("captain_position").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    unique("tournament_rosters_team_version_key").on(t.teamId, t.version),
    unique("tournament_rosters_id_team_key").on(t.id, t.teamId),
    check("tournament_rosters_version_check", sql`${t.version} > 0`),
    check(
      "tournament_rosters_captain_check",
      sql`${t.captainPosition} in ('TOP', 'JUNGLE', 'MIDDLE', 'BOTTOM', 'UTILITY')`,
    ),
  ],
);

export const tournamentTeamMembers = pgTable(
  "tournament_team_members",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    rosterId: uuid("roster_id")
      .notNull()
      .references(() => tournamentTeamRosters.id, { onDelete: "restrict" }),
    position: text("position").notNull(),
    memberId: uuid("member_id").references(() => members.id, {
      onDelete: "set null",
    }),
    memberIdSnapshot: uuid("member_id_snapshot").notNull(),
    memberNameSnapshot: text("member_name_snapshot").notNull(),
    comment: text("comment"),
  },
  (t) => [
    unique("tournament_members_roster_position_key").on(t.rosterId, t.position),
    unique("tournament_members_roster_member_key").on(
      t.rosterId,
      t.memberIdSnapshot,
    ),
    check(
      "tournament_members_position_check",
      sql`${t.position} in ('TOP', 'JUNGLE', 'MIDDLE', 'BOTTOM', 'UTILITY')`,
    ),
    check(
      "tournament_members_identity_check",
      sql`${t.memberId} is null or ${t.memberId} = ${t.memberIdSnapshot}`,
    ),
    check(
      "tournament_members_comment_check",
      sql`${t.comment} is null or char_length(${t.comment}) <= 100`,
    ),
    index("tournament_members_member_idx").on(t.memberId),
  ],
);

export const cachePolicy = pgTable("cache_policy", {
  id: text("id").primaryKey(),
  enabled: boolean("enabled").notNull().default(false),
  epoch: uuid("epoch").notNull().defaultRandom(),
});

export const cacheRevisions = pgTable("cache_revisions", {
  scope: text("scope").primaryKey(),
  revision: bigint("revision", { mode: "bigint" })
    .notNull()
    .default(sql`0`),
});

/**
 * Club members. The UUID is the member's stable primary identity; it must not
 * change when the name is edited or accounts are (un)linked.
 */
export const members = pgTable(
  "members",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    name: text("name").notNull(),
    normalizedName: text("normalized_name")
      .generatedAlwaysAs(sql`llvy_normalize_search_v1(name)`)
      .notNull(),
    birthYear: integer("birth_year"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [index("members_normalized_name_idx").using("hash", t.normalizedName)],
);

/** Each grant has a new identity; revocation never revives old sessions. */
export const adminCredentials = pgTable(
  "admin_credentials",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    memberId: uuid("member_id").references(() => members.id, {
      onDelete: "set null",
    }),
    keyHash: text("key_hash").notNull().unique(),
    issuedAt: timestamp("issued_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
  },
  (t) => [
    uniqueIndex("admin_credentials_active_member_idx")
      .on(t.memberId)
      .where(sql`${t.revokedAt} is null`),
    check(
      "admin_credentials_hash_format",
      sql`${t.keyHash} ~ '^[0-9a-f]{64}$'`,
    ),
  ],
);

/** Append-only through the application; no secrets or raw requests. */
export const auditLogs = pgTable(
  "audit_logs",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    occurredAt: timestamp("occurred_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    actorRole: text("actor_role"),
    actorMemberId: uuid("actor_member_id"),
    actorCredentialId: uuid("actor_credential_id"),
    actorAccountId: uuid("actor_account_id"),
    actorDiscordUserId: text("actor_discord_user_id"),
    actorAdminGrantId: uuid("actor_admin_grant_id"),
    actorUploaderGrantId: uuid("actor_uploader_grant_id"),
    actorName: text("actor_name"),
    action: text("action").notNull(),
    targetType: text("target_type").notNull(),
    targetId: text("target_id"),
    result: text("result").notNull(),
    before: jsonb("before"),
    after: jsonb("after"),
    requestId: uuid("request_id").notNull(),
  },
  (t) => [
    index("audit_logs_occurred_at_idx").on(t.occurredAt.desc(), t.id.desc()),
  ],
);

/**
 * Riot accounts. A member can own several. `memberId` is NULL while the account
 * is unlinked ("보류"); linking it later retroactively resolves all past
 * participants to that member.
 *
 * Identity: `puuid` is Riot's stable id and is the dedup key when present
 * (renames change game_name#tag_line but not the puuid). Pre-Riot-ID replays
 * may lack a puuid, so those rows fall back to (game_name, tag_line). The two
 * partial unique indexes keep each scheme independent.
 */
export const riotAccounts = pgTable(
  "riot_accounts",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    memberId: uuid("member_id").references(() => members.id, {
      onDelete: "set null",
    }),
    gameName: text("game_name").notNull(),
    tagLine: text("tag_line").notNull(),
    normalizedGameName: text("normalized_game_name")
      .generatedAlwaysAs(sql`llvy_normalize_search_v1(game_name)`)
      .notNull(),
    normalizedTagLine: text("normalized_tag_line")
      .generatedAlwaysAs(sql`llvy_normalize_search_v1(tag_line)`)
      .notNull(),
    nameObservedAt: timestamp("name_observed_at", { withTimezone: true }),
    puuid: text("puuid"),
    firstSeenAt: timestamp("first_seen_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    linkedAt: timestamp("linked_at", { withTimezone: true }),
  },
  (t) => [
    index("riot_accounts_normalized_name_idx").using(
      "hash",
      t.normalizedGameName,
    ),
    uniqueIndex("riot_accounts_puuid_key")
      .on(t.puuid)
      .where(sql`${t.puuid} is not null`),
    uniqueIndex("riot_accounts_game_name_tag_line_key")
      .on(t.gameName, t.tagLine)
      .where(sql`${t.puuid} is null`),
    index("riot_accounts_member_id_idx").on(t.memberId),
  ],
);

/**
 * A single ingested game. `playedAt` is always populated: a .rofl carries no
 * date, so it comes from the uploaded file's lastModified, falling back to the
 * upload date. Only the Korea calendar date is stored.
 */
export const games = pgTable(
  "games",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    fileHash: text("file_hash").notNull().unique(),
    blobUrl: text("blob_url").notNull(),
    originalFilename: text("original_filename"),
    playedAt: date("played_at", { mode: "string" }).notNull(),
    playedAtSource: text("played_at_source").notNull(),
    playedAtOverride: date("played_at_override", { mode: "string" }),
    comment: text("comment"),
    excludedAt: timestamp("excluded_at", { withTimezone: true }),
    durationMs: integer("duration_ms"),
    gameVersion: text("game_version"),
    winningTeam: integer("winning_team"),
    rawMetadata: jsonb("raw_metadata"),
    uploadedAt: timestamp("uploaded_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    check("games_comment_length", sql`char_length(${t.comment}) <= 30`),
    index("games_played_at_idx").on(t.playedAt),
    index("games_active_effective_date_idx")
      .on(
        sql`coalesce(${t.playedAtOverride}, ${t.playedAt}) desc`,
        t.uploadedAt.desc(),
        t.id.desc(),
      )
      .where(sql`${t.excludedAt} is null`),
    index("games_excluded_effective_date_idx")
      .on(
        sql`coalesce(${t.playedAtOverride}, ${t.playedAt}) desc`,
        t.uploadedAt.desc(),
        t.id.desc(),
      )
      .where(sql`${t.excludedAt} is not null`),
  ],
);

/**
 * Per-player stats for a game. References a riot account; the member is
 * resolved through `riotAccounts.memberId`. `position` is nullable because it
 * is unknown for non-5v5 modes and can be unreliable in off-role customs.
 */
export const gameParticipants = pgTable(
  "game_participants",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    gameId: uuid("game_id")
      .notNull()
      .references(() => games.id, { onDelete: "cascade" }),
    riotAccountId: uuid("riot_account_id")
      .notNull()
      .references(() => riotAccounts.id, { onDelete: "restrict" }),
    team: integer("team"),
    position: text("position"),
    champion: text("champion"),
    win: boolean("win"),
    kills: integer("kills"),
    deaths: integer("deaths"),
    assists: integer("assists"),
    goldEarned: integer("gold_earned"),
    rawStats: jsonb("raw_stats"),
  },
  (t) => [
    unique("game_participants_game_id_riot_account_id_key").on(
      t.gameId,
      t.riotAccountId,
    ),
    index("game_participants_riot_account_id_idx").on(t.riotAccountId),
  ],
);

export const tournamentGames = pgTable(
  "tournament_games",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tournamentId: uuid("tournament_id")
      .notNull()
      .references(() => tournaments.id, { onDelete: "restrict" }),
    kind: text("kind").notNull(),
    fileHash: text("file_hash").notNull().unique(),
    blobUrl: text("blob_url").notNull(),
    originalFilename: text("original_filename"),
    originalPlayedAt: date("original_played_at").notNull(),
    originalPlayedAtSource: text("original_played_at_source").notNull(),
    playedAt: date("played_at").notNull(),
    submittedBy: uuid("submitted_by")
      .notNull()
      .references(() => authAccounts.id, { onDelete: "restrict" }),
    uploadedAt: timestamp("uploaded_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    durationMs: integer("duration_ms"),
    gameVersion: text("game_version"),
    winningTeam: integer("winning_team"),
    reviewState: text("review_state").notNull(),
    revision: integer("revision").notNull().default(1),
    excludedAt: timestamp("excluded_at", { withTimezone: true }),
    blueKind: text("blue_kind").notNull(),
    blueTeamId: uuid("blue_team_id"),
    blueRosterId: uuid("blue_roster_id"),
    blueName: text("blue_name").notNull(),
    redKind: text("red_kind").notNull(),
    redTeamId: uuid("red_team_id"),
    redRosterId: uuid("red_roster_id"),
    redName: text("red_name").notNull(),
  },
  (t) => [
    check(
      "tournament_games_kind_check",
      sql`${t.kind} in ('official','scrim')`,
    ),
    check(
      "tournament_games_state_check",
      sql`${t.reviewState} in ('pending_review','confirmed') and (${t.kind} <> 'scrim' or ${t.reviewState} = 'confirmed')`,
    ),
    check(
      "tournament_games_sides_check",
      sql`
    ((${t.blueKind} = 'registered' and ${t.blueTeamId} is not null and ${t.blueRosterId} is not null) or (${t.blueKind} = 'scrim_opponent' and ${t.blueTeamId} is null and ${t.blueRosterId} is null)) and
    ((${t.redKind} = 'registered' and ${t.redTeamId} is not null and ${t.redRosterId} is not null) or (${t.redKind} = 'scrim_opponent' and ${t.redTeamId} is null and ${t.redRosterId} is null)) and
    (${t.blueKind} = 'registered' or ${t.redKind} = 'registered') and
    (${t.blueTeamId} is null or ${t.redTeamId} is null or ${t.blueTeamId} <> ${t.redTeamId}) and
    (${t.kind} <> 'official' or (${t.blueKind} = 'registered' and ${t.redKind} = 'registered'))`,
    ),
    index("tournament_games_list_idx").on(
      t.tournamentId,
      t.kind,
      t.reviewState,
      t.excludedAt,
      t.playedAt.desc(),
      t.uploadedAt.desc(),
      t.id.desc(),
    ),
    index("tournament_games_submitter_idx").on(t.submittedBy, t.reviewState),
    index("tournament_games_blue_idx").on(t.blueTeamId),
    index("tournament_games_red_idx").on(t.redTeamId),
  ],
);

export const tournamentGameParticipants = pgTable(
  "tournament_game_participants",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    gameId: uuid("game_id")
      .notNull()
      .references(() => tournamentGames.id, { onDelete: "restrict" }),
    riotAccountId: uuid("riot_account_id")
      .notNull()
      .references(() => riotAccounts.id, { onDelete: "restrict" }),
    team: integer("team").notNull(),
    rosterMemberId: uuid("roster_member_id").references(
      () => tournamentTeamMembers.id,
      { onDelete: "restrict" },
    ),
    memberIdSnapshot: uuid("member_id_snapshot"),
    memberNameSnapshot: text("member_name_snapshot"),
    accountNameSnapshot: text("account_name_snapshot").notNull(),
    ingestedIdentity: jsonb("ingested_identity").$type<{
      memberId: string | null;
      memberName: string | null;
    }>(),
    position: text("position"),
    champion: text("champion"),
    win: boolean("win"),
    kills: integer("kills"),
    deaths: integer("deaths"),
    assists: integer("assists"),
    goldEarned: integer("gold_earned"),
    rawStats: jsonb("raw_stats"),
  },
  (t) => [
    unique("tournament_participants_account_key").on(t.gameId, t.riotAccountId),
    check("tournament_participants_side_check", sql`${t.team} in (100,200)`),
    index("tournament_participants_account_idx").on(t.riotAccountId),
  ],
);

export const replayRegistry = pgTable(
  "replay_registry",
  {
    fileHash: text("file_hash").primaryKey(),
    inhouseGameId: uuid("inhouse_game_id")
      .unique()
      .references(() => games.id, { onDelete: "cascade" }),
    tournamentGameId: uuid("tournament_game_id")
      .unique()
      .references(() => tournamentGames.id, { onDelete: "restrict" }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    check(
      "replay_registry_owner_check",
      sql`num_nonnulls(${t.inhouseGameId}, ${t.tournamentGameId}) = 1`,
    ),
  ],
);

export const replayStoragePolicy = pgTable("replay_storage_policy", {
  id: text("id").primaryKey(),
  paused: boolean("paused").notNull().default(false),
  tournamentEnabled: boolean("tournament_enabled").notNull().default(false),
});

/**
 * One row per direct-to-Blob upload authorization. `/api/uploads` issues the
 * binding (id + secret nonce, returned once and stored only as a SHA-256 hash),
 * `/api/blob/upload` mints tokens only for the bound pathname, and
 * `/api/process` fetches/deletes only the exact Blob bound here. Rows move
 * pending → processing → processed | failed and are never reusable after
 * leaving `pending`; expired rows are reconciled before removal.
 */
export const pendingUploads = pgTable(
  "pending_uploads",
  {
    id: uuid("id").primaryKey(),
    nonceHash: text("nonce_hash").notNull(),
    channel: text("channel").notNull().default("browser"),
    deviceSessionId: uuid("device_session_id"),
    actorRole: text("actor_role"),
    actorMemberId: uuid("actor_member_id"),
    actorCredentialId: uuid("actor_credential_id"),
    actorAccountId: uuid("actor_account_id"),
    actorDiscordUserId: text("actor_discord_user_id"),
    actorAdminGrantId: uuid("actor_admin_grant_id"),
    actorUploaderGrantId: uuid("actor_uploader_grant_id"),
    actorName: text("actor_name"),
    auditMetadata: jsonb("audit_metadata").$type<{
      originalFilename: string | null;
      failure?: { reason: string; fileHash?: string };
    }>(),
    pathname: text("pathname").notNull(),
    state: text("state").notNull().default("pending"),
    blobUrl: text("blob_url"),
    tournamentContext:
      jsonb("tournament_context").$type<TournamentReplayContext>(),
    tournamentResult: jsonb("tournament_result").$type<{
      gameId: string;
      duplicate: boolean;
    }>(),
    cleanupClaimedAt: timestamp("cleanup_claimed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  },
  (t) => [index("pending_uploads_expires_at_idx").on(t.expiresAt)],
);

/** Atomic fixed-window budgets shared by all serverless instances. */
export const requestBudgets = pgTable("request_budgets", {
  key: text("key").primaryKey(),
  count: integer("count").notNull(),
  resetAt: timestamp("reset_at", { withTimezone: true }).notNull(),
});

/** Authentication identities deliberately have no game-member relationship. */
export const authMembershipVersion = pgSequence("auth_membership_version_seq");
export const authAccounts = pgTable(
  "auth_accounts",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    discordUserId: text("discord_user_id").notNull().unique(),
    username: text("username").notNull(),
    displayName: text("display_name").notNull(),
    registeredAt: timestamp("registered_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    lastLoginAt: timestamp("last_login_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    status: text("status").default("active").notNull(),
    suspendedAt: timestamp("suspended_at", { withTimezone: true }),
    suspensionReason: text("suspension_reason"),
    guildId: text("guild_id").notNull(),
    membershipStatus: text("membership_status").default("member").notNull(),
    membershipCheckedAt: timestamp("membership_checked_at", {
      withTimezone: true,
    }).notNull(),
    membershipVersion: bigint("membership_version", { mode: "number" })
      .default(0)
      .notNull(),
  },
  (t) => [
    check(
      "auth_accounts_discord_id",
      sql`${t.discordUserId} ~ '^[1-9][0-9]{0,19}$'`,
    ),
    check("auth_accounts_status", sql`${t.status} in ('active', 'suspended')`),
    check(
      "auth_accounts_profile_length",
      sql`char_length(${t.username}) between 1 and 128 and char_length(${t.displayName}) between 1 and 128`,
    ),
    index("auth_accounts_reconcile_idx").on(t.guildId, t.status, t.id),
  ],
);
/** No account/profile is created for a first-login rejection. Never expire
 * this watermark while older provider results could still be delivered. */
export const authMembershipDecisions = pgTable(
  "auth_membership_decisions",
  {
    guildId: text("guild_id").notNull(),
    discordUserId: text("discord_user_id").notNull(),
    version: bigint("version", { mode: "number" }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.guildId, t.discordUserId] })],
);

export const adminGrants = pgTable(
  "admin_grants",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    accountId: uuid("account_id")
      .notNull()
      .references(() => authAccounts.id, { onDelete: "restrict" }),
    issuedBy: uuid("issued_by")
      .notNull()
      .references(() => authAccounts.id),
    revokedBy: uuid("revoked_by").references(() => authAccounts.id),
    issuedAt: timestamp("issued_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
  },
  (t) => [
    uniqueIndex("admin_grants_active_account_idx")
      .on(t.accountId)
      .where(sql`${t.revokedAt} is null`),
  ],
);
export const uploaderGrants = pgTable(
  "uploader_grants",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    accountId: uuid("account_id")
      .notNull()
      .references(() => authAccounts.id, { onDelete: "restrict" }),
    issuedBy: uuid("issued_by")
      .notNull()
      .references(() => authAccounts.id),
    revokedBy: uuid("revoked_by").references(() => authAccounts.id),
    issuedAt: timestamp("issued_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
  },
  (t) => [
    uniqueIndex("uploader_grants_active_account_idx")
      .on(t.accountId)
      .where(sql`${t.revokedAt} is null`),
  ],
);
export const authSessions = pgTable(
  "auth_sessions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    referenceHash: text("reference_hash").notNull().unique(),
    kind: text("kind").notNull().default("browser"),
    accountId: uuid("account_id")
      .notNull()
      .references(() => authAccounts.id),
    guildId: text("guild_id").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
  },
  (t) => [
    index("auth_sessions_account_idx").on(t.accountId),
    index("auth_sessions_expiry_idx").on(t.expiresAt),
  ],
);
export const oauthLoginAttempts = pgTable(
  "oauth_login_attempts",
  {
    stateHash: text("state_hash").primaryKey(),
    bindingHash: text("binding_hash").notNull(),
    redirectTo: text("redirect_to").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    consumedAt: timestamp("consumed_at", { withTimezone: true }),
  },
  (t) => [index("oauth_login_attempts_expiry_idx").on(t.expiresAt)],
);
export const discordApiControls = pgTable("discord_api_controls", {
  key: text("key").primaryKey(),
  reason: text("reason"),
  blockedUntil: timestamp("blocked_until", { withTimezone: true }),
  probeOwner: uuid("probe_owner"),
  probeUntil: timestamp("probe_until", { withTimezone: true }),
  version: integer("version").default(0).notNull(),
});
export const authReconciliationRuns = pgTable("auth_reconciliation_runs", {
  key: text("key").primaryKey(),
  cursor: uuid("cursor"),
  cycleStartedAt: timestamp("cycle_started_at", { withTimezone: true }),
  lastCompletedAt: timestamp("last_completed_at", { withTimezone: true }),
  leaseOwner: uuid("lease_owner"),
  leaseUntil: timestamp("lease_until", { withTimezone: true }),
  status: text("status").default("idle").notNull(),
  examined: integer("examined").default(0).notNull(),
  suspended: integer("suspended").default(0).notNull(),
  failed: integer("failed").default(0).notNull(),
});

export const membersRelations = relations(members, ({ many }) => ({
  riotAccounts: many(riotAccounts),
}));

export const riotAccountsRelations = relations(
  riotAccounts,
  ({ one, many }) => ({
    member: one(members, {
      fields: [riotAccounts.memberId],
      references: [members.id],
    }),
    participants: many(gameParticipants),
  }),
);

export const gamesRelations = relations(games, ({ many }) => ({
  participants: many(gameParticipants),
}));

export const gameParticipantsRelations = relations(
  gameParticipants,
  ({ one }) => ({
    game: one(games, {
      fields: [gameParticipants.gameId],
      references: [games.id],
    }),
    riotAccount: one(riotAccounts, {
      fields: [gameParticipants.riotAccountId],
      references: [riotAccounts.id],
    }),
  }),
);

export type Member = typeof members.$inferSelect;
export type PendingUpload = typeof pendingUploads.$inferSelect;
export type RiotAccount = typeof riotAccounts.$inferSelect;
export type Game = typeof games.$inferSelect;
export type GameParticipant = typeof gameParticipants.$inferSelect;
export type NewGame = typeof games.$inferInsert;
export type NewGameParticipant = typeof gameParticipants.$inferInsert;

/** Desktop credentials and jobs have independent retention, never cascade from pending uploads. */
export const desktopSessions = pgTable(
  "desktop_sessions",
  {
    id: uuid("id")
      .primaryKey()
      .references(() => authSessions.id),
    accountId: uuid("account_id")
      .notNull()
      .references(() => authAccounts.id),
    role: text("role").notNull(),
    grantId: uuid("grant_id"),
    uploaderGrantId: uuid("uploader_grant_id"),
    mode: text("mode").notNull(),
    scopes: text("scopes").notNull(),
    name: text("name").notNull().default("LLVY Windows 업로더"),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    index("desktop_sessions_account_idx").on(t.accountId),
    check(
      "desktop_sessions_mode",
      sql`${t.mode} in ('transient','persistent')`,
    ),
    check(
      "desktop_sessions_role",
      sql`${t.role} in ('uploader','admin','owner')`,
    ),
  ],
);
export const desktopAuthRequests = pgTable(
  "desktop_auth_requests",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    clientId: text("client_id").notNull(),
    redirectUri: text("redirect_uri").notNull(),
    challenge: text("challenge").notNull(),
    state: text("state").notNull(),
    mode: text("mode").notNull(),
    status: text("status").notNull().default("pending"),
    accountId: uuid("account_id"),
    browserSessionId: uuid("browser_session_id"),
    role: text("role"),
    grantId: uuid("grant_id"),
    uploaderGrantId: uuid("uploader_grant_id"),
    replacedSessionId: uuid("replaced_session_id"),
    codeHash: text("code_hash").unique(),
    codeExpiresAt: timestamp("code_expires_at", { withTimezone: true }),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    index("desktop_auth_requests_expiry_idx").on(t.expiresAt),
    check(
      "desktop_auth_requests_mode",
      sql`${t.mode} in ('transient','persistent')`,
    ),
  ],
);
export const desktopCredentials = pgTable(
  "desktop_credentials",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    sessionId: uuid("session_id")
      .notNull()
      .references(() => desktopSessions.id),
    kind: text("kind").notNull(),
    tokenHash: text("token_hash").notNull().unique(),
    generation: integer("generation").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    consumedAt: timestamp("consumed_at", { withTimezone: true }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
  },
  (t) => [
    index("desktop_credentials_session_idx").on(t.sessionId),
    check("desktop_credentials_kind", sql`${t.kind} in ('access','refresh')`),
  ],
);
export const desktopUploadJobs = pgTable(
  "desktop_upload_jobs",
  {
    id: uuid("id").primaryKey(),
    deviceSessionId: uuid("device_session_id")
      .notNull()
      .references(() => desktopSessions.id),
    accountId: uuid("account_id").notNull(),
    idempotencyKey: text("idempotency_key").notNull(),
    fingerprint: text("fingerprint").notNull(),
    nonceHash: text("nonce_hash").notNull(),
    filename: text("filename"),
    size: integer("size"),
    lastModified: bigint("last_modified", { mode: "number" }),
    clientSha256: text("client_sha256"),
    serverSha256: text("server_sha256"),
    storeOrigin: text("store_origin").notNull(),
    pathname: text("pathname").notNull(),
    state: text("state").notNull().default("pending"),
    claimId: uuid("claim_id"),
    claimExpiresAt: timestamp("claim_expires_at", { withTimezone: true }),
    result: jsonb("result").$type<{ gameId: string; duplicate: boolean }>(),
    errorCode: text("error_code"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    reservationExpiresAt: timestamp("reservation_expires_at", {
      withTimezone: true,
    }).notNull(),
    resultExpiresAt: timestamp("result_expires_at", {
      withTimezone: true,
    }).notNull(),
    tombstoneExpiresAt: timestamp("tombstone_expires_at", {
      withTimezone: true,
    }).notNull(),
  },
  (t) => [
    unique("desktop_upload_jobs_device_key").on(
      t.deviceSessionId,
      t.idempotencyKey,
    ),
    index("desktop_upload_jobs_retention_idx").on(t.resultExpiresAt),
  ],
);
