CREATE TABLE "tournament_team_members" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"roster_id" uuid NOT NULL,
	"position" text NOT NULL,
	"member_id" uuid,
	"member_id_snapshot" uuid NOT NULL,
	"member_name_snapshot" text NOT NULL,
	"comment" text,
	CONSTRAINT "tournament_members_roster_position_key" UNIQUE("roster_id","position"),
	CONSTRAINT "tournament_members_roster_member_key" UNIQUE("roster_id","member_id_snapshot"),
	CONSTRAINT "tournament_members_position_check" CHECK ("tournament_team_members"."position" in ('TOP', 'JUNGLE', 'MIDDLE', 'BOTTOM', 'UTILITY')),
	CONSTRAINT "tournament_members_identity_check" CHECK ("tournament_team_members"."member_id" is null or "tournament_team_members"."member_id" = "tournament_team_members"."member_id_snapshot"),
	CONSTRAINT "tournament_members_comment_check" CHECK ("tournament_team_members"."comment" is null or char_length("tournament_team_members"."comment") <= 100)
);
--> statement-breakpoint
CREATE TABLE "tournament_team_rosters" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"team_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"captain_position" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tournament_rosters_team_version_key" UNIQUE("team_id","version"),
	CONSTRAINT "tournament_rosters_id_team_key" UNIQUE("id","team_id"),
	CONSTRAINT "tournament_rosters_version_check" CHECK ("tournament_team_rosters"."version" > 0),
	CONSTRAINT "tournament_rosters_captain_check" CHECK ("tournament_team_rosters"."captain_position" in ('TOP', 'JUNGLE', 'MIDDLE', 'BOTTOM', 'UTILITY'))
);
--> statement-breakpoint
CREATE TABLE "tournament_teams" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tournament_id" uuid NOT NULL,
	"name" text NOT NULL,
	"current_roster_id" uuid NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tournament_teams_id_tournament_key" UNIQUE("id","tournament_id"),
	CONSTRAINT "tournament_teams_name_check" CHECK (char_length("tournament_teams"."name") between 1 and 100 and btrim("tournament_teams"."name") <> ''),
	CONSTRAINT "tournament_teams_revision_check" CHECK ("tournament_teams"."revision" > 0)
);
--> statement-breakpoint
CREATE TABLE "tournaments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"starts_on" date NOT NULL,
	"ends_on" date,
	"status" text DEFAULT 'preparing' NOT NULL,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tournaments_name_check" CHECK (char_length("tournaments"."name") between 1 and 100 and btrim("tournaments"."name") <> ''),
	CONSTRAINT "tournaments_dates_check" CHECK ("tournaments"."ends_on" is null or "tournaments"."ends_on" >= "tournaments"."starts_on"),
	CONSTRAINT "tournaments_status_check" CHECK ("tournaments"."status" in ('preparing', 'ongoing', 'completed', 'cancelled'))
);
--> statement-breakpoint
ALTER TABLE "tournament_team_members" ADD CONSTRAINT "tournament_team_members_roster_id_tournament_team_rosters_id_fk" FOREIGN KEY ("roster_id") REFERENCES "public"."tournament_team_rosters"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tournament_team_members" ADD CONSTRAINT "tournament_team_members_member_id_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tournament_team_rosters" ADD CONSTRAINT "tournament_team_rosters_team_id_tournament_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."tournament_teams"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tournament_teams" ADD CONSTRAINT "tournament_teams_tournament_id_tournaments_id_fk" FOREIGN KEY ("tournament_id") REFERENCES "public"."tournaments"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "tournament_members_member_idx" ON "tournament_team_members" USING btree ("member_id");--> statement-breakpoint
CREATE INDEX "tournament_teams_list_idx" ON "tournament_teams" USING btree ("tournament_id","archived_at","created_at","id");--> statement-breakpoint
CREATE INDEX "tournaments_list_idx" ON "tournaments" USING btree ("archived_at","starts_on" DESC NULLS LAST,"id" DESC NULLS LAST);
--> statement-breakpoint
-- Circular references are checked only after the complete team is written.
ALTER TABLE tournament_teams ADD CONSTRAINT tournament_current_roster_fk
  FOREIGN KEY (current_roster_id, id) REFERENCES tournament_team_rosters (id, team_id)
  DEFERRABLE INITIALLY DEFERRED;
--> statement-breakpoint
ALTER TABLE tournament_team_rosters ADD CONSTRAINT tournament_captain_slot_fk
  FOREIGN KEY (id, captain_position) REFERENCES tournament_team_members (roster_id, position)
  DEFERRABLE INITIALLY DEFERRED;
--> statement-breakpoint
CREATE FUNCTION llvy_check_complete_roster() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE roster uuid;
BEGIN
  IF TG_TABLE_NAME = 'tournament_team_rosters' THEN roster := NEW.id;
  ELSIF TG_OP = 'DELETE' THEN roster := OLD.roster_id;
  ELSE roster := NEW.roster_id;
  END IF;
  IF EXISTS (SELECT 1 FROM tournament_team_rosters WHERE id = roster)
     AND (SELECT count(*) FROM tournament_team_members WHERE roster_id = roster) <> 5 THEN
    RAISE EXCEPTION 'A roster must contain exactly five players' USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER tournament_roster_complete AFTER INSERT ON tournament_team_rosters
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION llvy_check_complete_roster();
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER tournament_slots_complete AFTER INSERT OR UPDATE OR DELETE ON tournament_team_members
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION llvy_check_complete_roster();
--> statement-breakpoint
CREATE FUNCTION llvy_immutable_roster() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_TABLE_NAME = 'tournament_team_members' AND TG_OP = 'UPDATE'
     AND NEW.member_id IS NULL AND OLD.member_id IS NOT NULL
     AND (to_jsonb(NEW) - 'member_id') = (to_jsonb(OLD) - 'member_id') THEN RETURN NEW;
  END IF;
  RAISE EXCEPTION 'Roster versions are immutable' USING ERRCODE = '23514';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER tournament_roster_immutable BEFORE UPDATE OR DELETE ON tournament_team_rosters
  FOR EACH ROW EXECUTE FUNCTION llvy_immutable_roster();
--> statement-breakpoint
CREATE TRIGGER tournament_slots_immutable BEFORE UPDATE OR DELETE ON tournament_team_members
  FOR EACH ROW EXECUTE FUNCTION llvy_immutable_roster();
--> statement-breakpoint
INSERT INTO cache_revisions(scope, revision) VALUES ('tournaments', 1) ON CONFLICT DO NOTHING;
