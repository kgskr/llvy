ALTER TABLE "tournament_game_participants" ADD COLUMN "ingested_identity" jsonb;
--> statement-breakpoint
-- Only untouched scrims are known to retain their original ingestion snapshot.
-- A later confirmation/current account link cannot reconstruct the original.
UPDATE tournament_game_participants p
SET ingested_identity = jsonb_build_object('memberId', p.member_id_snapshot, 'memberName', p.member_name_snapshot)
FROM tournament_games g
WHERE g.id = p.game_id AND g.kind = 'scrim' AND g.revision = 1 AND p.roster_member_id IS NULL;
--> statement-breakpoint
CREATE FUNCTION llvy_preserve_ingested_identity() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.ingested_identity IS DISTINCT FROM OLD.ingested_identity THEN
    RAISE EXCEPTION 'Replay ingestion identity is immutable' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER tournament_ingestion_identity_immutable BEFORE UPDATE OF ingested_identity ON tournament_game_participants FOR EACH ROW EXECUTE FUNCTION llvy_preserve_ingested_identity();
