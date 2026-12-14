## MODIFIED Requirements

### Requirement: Protect all record mutations

Every game mutation SHALL require current browser admin or owner authority except that current browser uploaders MAY exclude and permanently delete games whose successful originating upload audit matches their account and game ID. The system SHALL validate identifiers and input on the server, check authority and ownership under transaction locks, and report errors without claiming success. Account-specific controls MUST stay outside shared cached projections.

#### Scenario: Unauthenticated direct invocation

- **WHEN** a caller without a valid web session invokes a game mutation
- **THEN** the server rejects it without changing any record

#### Scenario: Unauthorized direct invocation

- **WHEN** a viewer, duplicate submitter or uploader lacking successful attribution requests exclusion or deletion
- **THEN** no game or Blob changes

#### Scenario: Original uploader

- **WHEN** a current uploader opens a game they originally registered via browser or desktop
- **THEN** they can exclude an active game and request permanent deletion for active or excluded games but cannot restore, edit dates or edit comments

## ADDED Requirements

### Requirement: Permanently delete a replay

Authorized users SHALL explicitly confirm permanent deletion. The service SHALL delete the game, participants and original Blob, preserve shared accounts and historical audits, audit deletion and invalidate affected reads. Only a unique stored replay path in the configured store MAY be deleted.

#### Scenario: Successful deletion

- **WHEN** a permitted user confirms and deletion succeeds
- **THEN** the game disappears from both lists, detail and aggregates and the same file can be registered anew

#### Scenario: Failure

- **WHEN** confirmation is missing, the path is unsafe or Blob deletion fails
- **THEN** the service does not commit database deletion or report success
