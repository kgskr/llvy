import { mkdtemp, cp, readFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { expect, it } from "vitest";

it("backfills only known ingestion identities and preserves legacy confirmation history", async () => {
  const client = new PGlite();
  try {
    // Minimal pre-0013 rows isolate the backfill rules; the test below also
    // applies the complete migration chain against the real schema.
    await client.exec(`
      CREATE TABLE tournament_games(id integer PRIMARY KEY, kind text, revision integer);
      CREATE TABLE tournament_game_participants(
        game_id integer, roster_member_id text, member_id_snapshot text, member_name_snapshot text
      );
      INSERT INTO tournament_games VALUES (1,'scrim',1),(2,'scrim',1),(3,'official',1),(4,'scrim',2),(5,'scrim',1);
      INSERT INTO tournament_game_participants VALUES
        (1,NULL,'member-1','Original'),(2,NULL,NULL,NULL),
        (3,'roster-3','member-3','Confirmed'),(4,NULL,'member-4','Corrected'),
        (5,'roster-5','member-5','Legacy confirmation');
    `);
    await client.exec(
      await readFile("drizzle/0013_tournament_ingestion_identity.sql", "utf8"),
    );
    expect(
      (
        await client.query(
          "SELECT game_id, ingested_identity FROM tournament_game_participants ORDER BY game_id",
        )
      ).rows,
    ).toEqual([
      {
        game_id: 1,
        ingested_identity: { memberId: "member-1", memberName: "Original" },
      },
      { game_id: 2, ingested_identity: { memberId: null, memberName: null } },
      { game_id: 3, ingested_identity: null },
      { game_id: 4, ingested_identity: null },
      { game_id: 5, ingested_identity: null },
    ]);
    expect(
      (
        await client.query(
          "SELECT member_name_snapshot FROM tournament_game_participants WHERE game_id=3",
        )
      ).rows,
    ).toEqual([{ member_name_snapshot: "Confirmed" }]);
    await expect(
      client.exec(
        "UPDATE tournament_game_participants SET ingested_identity='{}' WHERE game_id=1",
      ),
    ).rejects.toThrow("immutable");
    // Confirmation attribution remains mutable without touching ingestion identity.
    await client.exec(
      "UPDATE tournament_game_participants SET roster_member_id=NULL,member_id_snapshot=NULL,member_name_snapshot=NULL",
    );
    expect(
      (
        await client.query(
          "SELECT ingested_identity FROM tournament_game_participants WHERE game_id=1",
        )
      ).rows,
    ).toEqual([
      { ingested_identity: { memberId: "member-1", memberName: "Original" } },
    ]);
  } finally {
    await client.close();
  }
});

it("backfills legacy owners without changing IDs/URLs, gates claims during maintenance and resumes existing reservations", async () => {
  const folder = await mkdtemp(join(tmpdir(), "llvy-replay-migration-"));
  const client = new PGlite();
  try {
    await cp("drizzle", folder, { recursive: true });
    const path = join(folder, "meta/_journal.json");
    const journal = JSON.parse(await readFile(path, "utf8"));
    journal.entries = journal.entries.filter(
      (entry: { idx: number }) => entry.idx < 12,
    );
    await writeFile(path, JSON.stringify(journal));
    const db = drizzle(client);
    await migrate(db, { migrationsFolder: folder });
    const id = randomUUID(),
      uploadId = randomUUID(),
      url = "https://example.invalid/legacy.rofl",
      hash = "a".repeat(64);
    await client.query(
      "INSERT INTO games(id,file_hash,blob_url,played_at,played_at_source) VALUES($1,$2,$3,'2026-10-01','uploaded_at')",
      [id, hash, url],
    );
    await client.query(
      "INSERT INTO pending_uploads(id,nonce_hash,pathname,expires_at) VALUES($1,'fixture-nonce','replays/legacy.rofl',now()+interval '1 day')",
      [uploadId],
    );
    await migrate(db, { migrationsFolder: "drizzle" });
    expect(
      (
        await client.query(
          "SELECT g.id,g.blob_url,r.inhouse_game_id,r.file_hash FROM games g JOIN replay_registry r ON r.inhouse_game_id=g.id",
        )
      ).rows,
    ).toEqual([{ id, blob_url: url, inhouse_game_id: id, file_hash: hash }]);
    expect(
      (
        await client.query(
          "SELECT tournament_context FROM pending_uploads WHERE id=$1",
          [uploadId],
        )
      ).rows,
    ).toEqual([{ tournament_context: null }]);
    expect(
      (
        await client.query(
          "SELECT tournament_enabled FROM replay_storage_policy",
        )
      ).rows,
    ).toEqual([{ tournament_enabled: false }]);
    await client.exec("UPDATE replay_storage_policy SET paused=true");
    for (const state of ["processing", "cleaning"])
      await expect(
        client.query("UPDATE pending_uploads SET state=$1 WHERE id=$2", [
          state,
          uploadId,
        ]),
      ).rejects.toThrow("paused");
    await expect(
      client.query(
        "INSERT INTO games(file_hash,blob_url,played_at,played_at_source) VALUES($1,'https://example.invalid/new.rofl','2026-10-01','uploaded_at')",
        ["b".repeat(64)],
      ),
    ).rejects.toThrow("paused");
    await client.exec("UPDATE replay_storage_policy SET paused=false");
    await client.query(
      "UPDATE pending_uploads SET state='processing' WHERE id=$1",
      [uploadId],
    );
    expect(
      (
        await client.query("SELECT state FROM pending_uploads WHERE id=$1", [
          uploadId,
        ])
      ).rows,
    ).toEqual([{ state: "processing" }]);
    expect(
      (
        await client.query(
          "SELECT count(*)::int AS missing FROM games g LEFT JOIN replay_registry r ON r.inhouse_game_id=g.id AND r.file_hash=g.file_hash WHERE r.file_hash IS NULL",
        )
      ).rows,
    ).toEqual([{ missing: 0 }]);
    // Disabling future tournament registrations does not erase the common ownership infrastructure.
    await client.exec(
      "UPDATE replay_storage_policy SET tournament_enabled=false",
    );
    expect(
      (
        await client.query(
          "SELECT count(*)::int AS owners FROM replay_registry",
        )
      ).rows,
    ).toEqual([{ owners: 1 }]);
  } finally {
    await client.close();
    await rm(folder, { recursive: true, force: true });
  }
}, 30_000);
