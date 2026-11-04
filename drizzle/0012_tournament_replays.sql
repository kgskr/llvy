CREATE TABLE "replay_registry" (
	"file_hash" text PRIMARY KEY NOT NULL,
	"inhouse_game_id" uuid,
	"tournament_game_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "replay_registry_inhouse_game_id_unique" UNIQUE("inhouse_game_id"),
	CONSTRAINT "replay_registry_tournament_game_id_unique" UNIQUE("tournament_game_id"),
	CONSTRAINT "replay_registry_owner_check" CHECK (num_nonnulls("replay_registry"."inhouse_game_id", "replay_registry"."tournament_game_id") = 1)
);
--> statement-breakpoint
CREATE TABLE "replay_storage_policy" (
	"id" text PRIMARY KEY NOT NULL,
	"paused" boolean DEFAULT false NOT NULL,
	"tournament_enabled" boolean DEFAULT false NOT NULL
);
--> statement-breakpoint
CREATE TABLE "tournament_game_participants" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"game_id" uuid NOT NULL,
	"riot_account_id" uuid NOT NULL,
	"team" integer NOT NULL,
	"roster_member_id" uuid,
	"member_id_snapshot" uuid,
	"member_name_snapshot" text,
	"account_name_snapshot" text NOT NULL,
	"position" text,
	"champion" text,
	"win" boolean,
	"kills" integer,
	"deaths" integer,
	"assists" integer,
	"gold_earned" integer,
	"raw_stats" jsonb,
	CONSTRAINT "tournament_participants_account_key" UNIQUE("game_id","riot_account_id"),
	CONSTRAINT "tournament_participants_side_check" CHECK ("tournament_game_participants"."team" in (100,200))
);
--> statement-breakpoint
CREATE TABLE "tournament_games" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tournament_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"file_hash" text NOT NULL,
	"blob_url" text NOT NULL,
	"original_filename" text,
	"original_played_at" date NOT NULL,
	"original_played_at_source" text NOT NULL,
	"played_at" date NOT NULL,
	"submitted_by" uuid NOT NULL,
	"uploaded_at" timestamp with time zone DEFAULT now() NOT NULL,
	"duration_ms" integer,
	"game_version" text,
	"winning_team" integer,
	"review_state" text NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	"excluded_at" timestamp with time zone,
	"blue_kind" text NOT NULL,
	"blue_team_id" uuid,
	"blue_roster_id" uuid,
	"blue_name" text NOT NULL,
	"red_kind" text NOT NULL,
	"red_team_id" uuid,
	"red_roster_id" uuid,
	"red_name" text NOT NULL,
	CONSTRAINT "tournament_games_file_hash_unique" UNIQUE("file_hash"),
	CONSTRAINT "tournament_games_kind_check" CHECK ("tournament_games"."kind" in ('official','scrim')),
	CONSTRAINT "tournament_games_state_check" CHECK ("tournament_games"."review_state" in ('pending_review','confirmed') and ("tournament_games"."kind" <> 'scrim' or "tournament_games"."review_state" = 'confirmed')),
	CONSTRAINT "tournament_games_sides_check" CHECK (
    (("tournament_games"."blue_kind" = 'registered' and "tournament_games"."blue_team_id" is not null and "tournament_games"."blue_roster_id" is not null) or ("tournament_games"."blue_kind" = 'scrim_opponent' and "tournament_games"."blue_team_id" is null and "tournament_games"."blue_roster_id" is null)) and
    (("tournament_games"."red_kind" = 'registered' and "tournament_games"."red_team_id" is not null and "tournament_games"."red_roster_id" is not null) or ("tournament_games"."red_kind" = 'scrim_opponent' and "tournament_games"."red_team_id" is null and "tournament_games"."red_roster_id" is null)) and
    ("tournament_games"."blue_kind" = 'registered' or "tournament_games"."red_kind" = 'registered') and
    ("tournament_games"."blue_team_id" is null or "tournament_games"."red_team_id" is null or "tournament_games"."blue_team_id" <> "tournament_games"."red_team_id") and
    ("tournament_games"."kind" <> 'official' or ("tournament_games"."blue_kind" = 'registered' and "tournament_games"."red_kind" = 'registered')))
);
--> statement-breakpoint
ALTER TABLE "pending_uploads" ADD COLUMN "tournament_context" jsonb;--> statement-breakpoint
ALTER TABLE "pending_uploads" ADD COLUMN "tournament_result" jsonb;--> statement-breakpoint
ALTER TABLE "replay_registry" ADD CONSTRAINT "replay_registry_inhouse_game_id_games_id_fk" FOREIGN KEY ("inhouse_game_id") REFERENCES "public"."games"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "replay_registry" ADD CONSTRAINT "replay_registry_tournament_game_id_tournament_games_id_fk" FOREIGN KEY ("tournament_game_id") REFERENCES "public"."tournament_games"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tournament_game_participants" ADD CONSTRAINT "tournament_game_participants_game_id_tournament_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."tournament_games"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tournament_game_participants" ADD CONSTRAINT "tournament_game_participants_riot_account_id_riot_accounts_id_fk" FOREIGN KEY ("riot_account_id") REFERENCES "public"."riot_accounts"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tournament_game_participants" ADD CONSTRAINT "tournament_game_participants_roster_member_id_tournament_team_members_id_fk" FOREIGN KEY ("roster_member_id") REFERENCES "public"."tournament_team_members"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tournament_games" ADD CONSTRAINT "tournament_games_tournament_id_tournaments_id_fk" FOREIGN KEY ("tournament_id") REFERENCES "public"."tournaments"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tournament_games" ADD CONSTRAINT "tournament_games_submitted_by_auth_accounts_id_fk" FOREIGN KEY ("submitted_by") REFERENCES "public"."auth_accounts"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "tournament_participants_account_idx" ON "tournament_game_participants" USING btree ("riot_account_id");--> statement-breakpoint
CREATE INDEX "tournament_games_list_idx" ON "tournament_games" USING btree ("tournament_id","kind","review_state","excluded_at","played_at" DESC NULLS LAST,"uploaded_at" DESC NULLS LAST,"id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "tournament_games_submitter_idx" ON "tournament_games" USING btree ("submitted_by","review_state");--> statement-breakpoint
CREATE INDEX "tournament_games_blue_idx" ON "tournament_games" USING btree ("blue_team_id");--> statement-breakpoint
CREATE INDEX "tournament_games_red_idx" ON "tournament_games" USING btree ("red_team_id");
--> statement-breakpoint
ALTER TABLE tournament_games ADD CONSTRAINT tournament_blue_team_fk FOREIGN KEY (blue_team_id, tournament_id) REFERENCES tournament_teams (id, tournament_id);
--> statement-breakpoint
ALTER TABLE tournament_games ADD CONSTRAINT tournament_red_team_fk FOREIGN KEY (red_team_id, tournament_id) REFERENCES tournament_teams (id, tournament_id);
--> statement-breakpoint
ALTER TABLE tournament_games ADD CONSTRAINT tournament_blue_roster_fk FOREIGN KEY (blue_roster_id, blue_team_id) REFERENCES tournament_team_rosters (id, team_id);
--> statement-breakpoint
ALTER TABLE tournament_games ADD CONSTRAINT tournament_red_roster_fk FOREIGN KEY (red_roster_id, red_team_id) REFERENCES tournament_team_rosters (id, team_id);
--> statement-breakpoint
INSERT INTO replay_storage_policy(id, paused, tournament_enabled) VALUES ('replays', false, false);
--> statement-breakpoint
-- Lock the legacy owner table across the backfill and trigger installation.
LOCK TABLE games IN SHARE ROW EXCLUSIVE MODE;
--> statement-breakpoint
INSERT INTO replay_registry(file_hash, inhouse_game_id) SELECT file_hash, id FROM games;
--> statement-breakpoint
CREATE FUNCTION llvy_replay_write_gate() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE policy replay_storage_policy%ROWTYPE;
BEGIN
  SELECT * INTO STRICT policy FROM replay_storage_policy WHERE id = 'replays' FOR SHARE;
  IF policy.paused THEN RAISE EXCEPTION 'Replay writes are paused for maintenance' USING ERRCODE = '55000'; END IF;
  IF TG_TABLE_NAME = 'tournament_games' AND NOT policy.tournament_enabled THEN
    RAISE EXCEPTION 'Tournament replay submission is disabled' USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER replay_inhouse_gate BEFORE INSERT ON games FOR EACH ROW EXECUTE FUNCTION llvy_replay_write_gate();
--> statement-breakpoint
CREATE TRIGGER replay_tournament_gate BEFORE INSERT ON tournament_games FOR EACH ROW EXECUTE FUNCTION llvy_replay_write_gate();
--> statement-breakpoint
CREATE TRIGGER replay_reservation_gate BEFORE INSERT ON pending_uploads FOR EACH ROW EXECUTE FUNCTION llvy_replay_write_gate();
--> statement-breakpoint
CREATE TRIGGER replay_processing_gate BEFORE UPDATE OF state ON pending_uploads FOR EACH ROW WHEN (NEW.state IN ('processing', 'cleaning')) EXECUTE FUNCTION llvy_replay_write_gate();
--> statement-breakpoint
CREATE FUNCTION llvy_register_replay_owner() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_TABLE_NAME = 'games' THEN
    INSERT INTO replay_registry(file_hash, inhouse_game_id) VALUES (NEW.file_hash, NEW.id);
  ELSE
    INSERT INTO replay_registry(file_hash, tournament_game_id) VALUES (NEW.file_hash, NEW.id);
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER replay_register_inhouse AFTER INSERT ON games FOR EACH ROW EXECUTE FUNCTION llvy_register_replay_owner();
--> statement-breakpoint
CREATE TRIGGER replay_register_tournament AFTER INSERT ON tournament_games FOR EACH ROW EXECUTE FUNCTION llvy_register_replay_owner();
--> statement-breakpoint
CREATE FUNCTION llvy_validate_replay_registry() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE owner_hash text;
BEGIN
  IF NEW.inhouse_game_id IS NOT NULL THEN SELECT file_hash INTO owner_hash FROM games WHERE id=NEW.inhouse_game_id;
  ELSE SELECT file_hash INTO owner_hash FROM tournament_games WHERE id=NEW.tournament_game_id;
  END IF;
  IF owner_hash IS DISTINCT FROM NEW.file_hash THEN RAISE EXCEPTION 'Replay owner hash mismatch' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER replay_registry_hash BEFORE INSERT OR UPDATE ON replay_registry FOR EACH ROW EXECUTE FUNCTION llvy_validate_replay_registry();
--> statement-breakpoint
CREATE FUNCTION llvy_preserve_replay_hash() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.file_hash IS DISTINCT FROM OLD.file_hash THEN RAISE EXCEPTION 'Replay content identity is immutable' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER replay_inhouse_hash BEFORE UPDATE OF file_hash ON games FOR EACH ROW EXECUTE FUNCTION llvy_preserve_replay_hash();
--> statement-breakpoint
CREATE TRIGGER replay_tournament_hash BEFORE UPDATE OF file_hash ON tournament_games FOR EACH ROW EXECUTE FUNCTION llvy_preserve_replay_hash();
--> statement-breakpoint
CREATE FUNCTION llvy_preserve_replay_registry() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.inhouse_game_id IS NOT NULL AND EXISTS (SELECT 1 FROM games WHERE id=OLD.inhouse_game_id)
    AND NOT EXISTS (SELECT 1 FROM replay_registry WHERE inhouse_game_id=OLD.inhouse_game_id) THEN
    RAISE EXCEPTION 'Replay owner registry entry is required' USING ERRCODE='23514';
  END IF;
  IF OLD.tournament_game_id IS NOT NULL AND EXISTS (SELECT 1 FROM tournament_games WHERE id=OLD.tournament_game_id)
    AND NOT EXISTS (SELECT 1 FROM replay_registry WHERE tournament_game_id=OLD.tournament_game_id) THEN
    RAISE EXCEPTION 'Replay owner registry entry is required' USING ERRCODE='23514';
  END IF;
  RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER replay_registry_required AFTER DELETE OR UPDATE ON replay_registry DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION llvy_preserve_replay_registry();
