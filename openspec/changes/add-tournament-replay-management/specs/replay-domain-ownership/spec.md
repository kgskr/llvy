## ADDED Requirements

### Requirement: Share deterministic account lock ordering across replay domains

In-house and tournament replay ingestion SHALL use the same locale-independent binary comparator for participant account resolution and locking. The comparator SHALL preserve stable PUUID identity when present and the supported game-name/tag-line fallback otherwise. Existing bounded retries for confirmed deadlock or serialization rollbacks and unknown commit outcome protections SHALL remain unchanged.

#### Scenario: Overlapping mixed-case replay identities

- **WHEN** in-house and tournament replays contain overlapping PUUID or legacy Riot-ID identities whose binary and locale orders differ
- **THEN** both ingestion paths SHALL resolve and lock them in the same binary identity order rather than acquiring opposite orders solely because of their destination

### Requirement: Reject unavailable writes without consuming unaccepted reservations

Reservation budget debits, the accepted reservation and its audit SHALL commit atomically. Policy pause or disabled tournament submission SHALL return an explicit retryable service-unavailable result and preserve the bound Blob. Only a confirmed rolled-back writer with the same actor, nonce, URL and processing claim may release that claim; unknown commit outcomes MUST retain reconciliation protections. Browser queues SHALL stop and require explicit retry with the existing fresh-reservation policy. Maintenance SHALL report paused when its cleanup claim is blocked by policy.

#### Scenario: Reservation validation fails

- **WHEN** authority, destination, policy or reservation audit rejects a reservation
- **THEN** no reservation or budget debit from that attempt commits

#### Scenario: Policy changes during transfer

- **WHEN** an upload is paused before claim or its confirmed-rollback persistence is rejected by policy
- **THEN** processing returns 503 without deleting its Blob or writing terminal failure, and its unexpired binding can be claimed after service resumes

#### Scenario: Maintenance is paused

- **WHEN** the cleanup claim is rejected by the maintenance gate
- **THEN** the batch reports paused without deleting the unclaimed object

#### Scenario: Desktop policy rejection after transfer

- **WHEN** a desktop writer is conclusively rolled back by policy after claiming its uploaded object
- **THEN** it atomically restores only the matching authorized device/nonce/claim's unfinished job and binding while both the claim and reservation remain unexpired, and returns an existing-shape retryable 503 with Retry-After 30, allowing the same reservation and Blob to resume without additional budget or PUT

#### Scenario: Desktop recovery cannot prove ownership or release

- **WHEN** the claim changed, its expiry is missing or elapsed, the reservation expired, cleanup claimed it, a result exists, release failed, or the commit outcome is uncertain
- **THEN** recovery does not reset that claim or delete its Blob, and existing result/unknown-outcome protections remain effective

#### Scenario: Desktop policy rejection before processing

- **WHEN** policy rejects a desktop reservation or processing claim before transfer processing begins
- **THEN** the response uses the existing temporarily_unavailable 503 shape with Retry-After 30, and the rejected transaction leaves no partial reservation or budget debit

### Requirement: Maintain one replay owner across storage domains

Every persisted replay SHALL have exactly one global file-hash registry entry referencing exactly one existing in-house or tournament game through enforced foreign keys and an exclusive-owner constraint. Each game SHALL have at most one registry owner entry and matching file hash. Registration of game, participants, owner and result SHALL be atomic. Database uniqueness MUST serialize competing uploads of the same content across domains; a preflight lookup alone is insufficient. Excluded and pending-review games SHALL retain ownership.

#### Scenario: In-house and tournament uploads race

- **WHEN** the same replay is concurrently ingested into in-house and tournament destinations
- **THEN** exactly one owner/game commits and the other attempt leaves no partial game or participant writes

#### Scenario: Failed registration rolls back

- **WHEN** the ownership or audit write fails after participant insertion
- **THEN** the entire registration rolls back and no hash claim or successful result remains

### Requirement: Bind upload reservations to immutable destination context

Tournament reservations SHALL bind the verified actor, exact Blob path, tournament, kind, selected sides, applicable roster versions and game date. Subsequent transfer/process calls MUST NOT replace that context. Final persistence SHALL revalidate current authority and relevant tournament/team state with the existing reservation ownership and concurrency protections. Existing reservations without tournament context SHALL remain in-house. All destinations SHALL share existing account/global reservation budgets and limits rather than creating a new allowance.

#### Scenario: Swap the tournament during processing

- **WHEN** a process request supplies a destination different from its reserved destination
- **THEN** no game is stored in the substituted destination

#### Scenario: Roster changes after reservation

- **WHEN** a selected registered team's current roster changes before processing
- **THEN** the explicitly selected immutable version remains the selected version rather than being silently replaced

#### Scenario: State or authority changes before persistence

- **WHEN** the selected tournament/team becomes unavailable or the uploader loses authority before the final protected write
- **THEN** no new game commits under the stale reservation authority/state

### Requirement: Distinguish duplicates from destination conflicts

A repeated replay for its existing domain, tournament, kind and side/team context SHALL return the existing record without creating another or restoring an excluded game. A hash already owned by a different context SHALL return an explicit conflict and MUST NOT copy, move or reclassify the existing record. Different dates or roster corrections SHALL use authorized correction actions rather than reinterpret a repeated upload.

Returning an existing record SHALL remain subject to current record-read authority. Duplicate submission MUST NOT transfer original submitter ownership or grant access. For another submitter's pending-review or excluded game, an uploader SHALL receive only its own upload identifier and duplicate status, with no original game ID, link, review reason or participant DTO. Original submitter identity SHALL persist on the game independently of pending-reservation and audit retention. Status and detail retrieval SHALL enforce the same policy.

#### Scenario: Another uploader repeats a private official replay

- **WHEN** uploader B submits the same context and file as uploader A's pending official game
- **THEN** B receives a duplicate acknowledgement for B's upload without A's game identifier, link or review data, and A remains the original submitter

#### Scenario: Original submitter retrieves a pending result after cleanup

- **WHEN** the original submitter requests its pending official record after reservation cleanup
- **THEN** record access uses the persisted submitting account and current read authority, without exposing owner-only audit records

#### Scenario: Replay already exists as in-house

- **WHEN** a user submits an in-house replay to a tournament
- **THEN** the UI identifies the context conflict without duplicating or moving the original

#### Scenario: Replay belongs to another tournament

- **WHEN** a user submits an existing tournament replay to a different tournament or switches official/scrim context
- **THEN** registration fails with a context conflict and original ownership remains unchanged

### Requirement: Preserve existing desktop result semantics

Existing desktop uploads SHALL continue to target in-house games without new tournament input or schema requirements. If their hash belongs to a tournament game, the server SHALL return an existing-shape terminal failed result with a safe context-conflict error code and no fabricated in-house game ID or link. It MUST NOT report completed/duplicate for an incompatible destination. Existing in-house completed/duplicate status recovery, revocation and reservation semantics SHALL remain compatible with the fixed contract and supported client.

#### Scenario: Desktop repeats a tournament replay

- **WHEN** an existing desktop client uploads a hash already stored in the tournament domain
- **THEN** it receives a terminal failed result without a broken `/games/` success path, and the tournament original remains intact

#### Scenario: Recover a prior in-house desktop result

- **WHEN** a client queries an existing successful in-house job after migration
- **THEN** it receives the same valid game identity/path and result semantics

### Requirement: Migrate ownership before enabling new writes

Before accepting tournament writes, the system SHALL backfill every existing game into the registry, verify complete and unique ownership, and switch all web/desktop writers and cleanup paths to the common rules. In-flight processing and cleanup SHALL be drained or safely coordinated during cutover. Legacy pending uploads SHALL retain their in-house meaning and terminal results. Rollback MUST preserve stored tournament data and the cleanup/ownership protection needed by it.

#### Scenario: Legacy writer has not been switched

- **WHEN** any production writer can still bypass the registry
- **THEN** tournament upload enablement remains blocked

#### Scenario: Disable the new feature after use

- **WHEN** tournament submission is disabled after games were stored
- **THEN** canonical tournament replays and their ownership remain protected and are not removed by an older cleanup path
