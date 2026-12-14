import { randomUUID } from "node:crypto";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { expect, it } from "vitest";

it("initializes replay guards and resumes pending uploads after maintenance", async () => {
  const client = new PGlite();
  try {
    const db = drizzle(client);
    await migrate(db, { migrationsFolder: "drizzle" });
    await migrate(db, { migrationsFolder: "drizzle" });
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
    await expect(
      client.query("UPDATE games SET file_hash='changed' WHERE id=$1", [id]),
    ).rejects.toThrow("immutable");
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
  } finally {
    await client.close();
  }
}, 30000);
