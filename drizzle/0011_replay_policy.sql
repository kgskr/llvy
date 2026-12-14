CREATE TABLE "replay_storage_policy" (
	"id" text PRIMARY KEY NOT NULL,
	"paused" boolean DEFAULT false NOT NULL
);

--> statement-breakpoint
INSERT INTO replay_storage_policy(id, paused) VALUES ('replays', false);
--> statement-breakpoint
CREATE FUNCTION replay_write_gate() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE policy replay_storage_policy%ROWTYPE;
BEGIN
  SELECT * INTO STRICT policy FROM replay_storage_policy WHERE id = 'replays' FOR SHARE;
  IF policy.paused THEN RAISE EXCEPTION 'Replay writes are paused for maintenance' USING ERRCODE = '55000'; END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER replay_inhouse_gate BEFORE INSERT ON games FOR EACH ROW EXECUTE FUNCTION replay_write_gate();
--> statement-breakpoint
CREATE TRIGGER replay_reservation_gate BEFORE INSERT ON pending_uploads FOR EACH ROW EXECUTE FUNCTION replay_write_gate();
--> statement-breakpoint
CREATE TRIGGER replay_processing_gate BEFORE UPDATE OF state ON pending_uploads FOR EACH ROW WHEN (NEW.state IN ('processing', 'cleaning')) EXECUTE FUNCTION replay_write_gate();
--> statement-breakpoint
CREATE FUNCTION replay_preserve_replay_hash() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.file_hash IS DISTINCT FROM OLD.file_hash THEN RAISE EXCEPTION 'Replay content identity is immutable' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER replay_inhouse_hash BEFORE UPDATE OF file_hash ON games FOR EACH ROW EXECUTE FUNCTION replay_preserve_replay_hash();
