## MODIFIED Requirements

### Requirement: Enforce unique games by content hash

The system SHALL store each replay's content hash on its game record and MUST enforce that the hash is unique across all in-house and tournament games through a shared replay registry. Existing in-house game identities and local hash constraints SHALL be preserved. The registry and owning game SHALL be written atomically and SHALL distinguish same-context duplicates from cross-context conflicts without copying or moving the original replay.

#### Scenario: Duplicate hash is not inserted

- **WHEN** a game with a content hash equal to an existing game is submitted for storage
- **THEN** the system does not insert a second game record for that hash

#### Scenario: Hash is already owned by the other storage domain

- **WHEN** the hash already belongs to an in-house or tournament game outside the requested destination context
- **THEN** the system reports a context conflict and preserves the existing owner and canonical Blob

#### Scenario: Concurrent claims across domains

- **WHEN** in-house and tournament writes compete for the same previously unseen hash
- **THEN** database-enforced uniqueness allows exactly one atomic game/participant/owner commit
