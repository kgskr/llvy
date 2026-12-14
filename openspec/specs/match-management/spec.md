# match-management

## Purpose

Manage game exclusion, calendar dates and comments through authorized audited mutations.

## Requirements

### Requirement: Reversibly exclude games

The system SHALL allow admins and owners to exclude and restore games without deleting their participants, content hashes, or replay blobs. Default game lists and member history MUST omit excluded games. A separate excluded list and the game detail SHALL allow restoration.

#### Scenario: Exclude and restore a game

- **WHEN** an administrator excludes a game and later restores it
- **THEN** it disappears from the active list and member aggregates, remains available in excluded records, and reappears after restoration with the original data

#### Scenario: Duplicate upload of an excluded game

- **WHEN** an excluded replay is uploaded again
- **THEN** the existing game is returned without duplicating or automatically restoring it

### Requirement: Correct game dates while preserving the original

The system SHALL accept a valid manually entered calendar date and use it for game and member-history ordering. The original date and source MUST remain available. Admins and owners SHALL be able to clear the override and restore the original value.

#### Scenario: Correct and reset a date

- **WHEN** an administrator saves a valid date and later restores the original date
- **THEN** the effective date and source change to manual and then return to the preserved original value and source

#### Scenario: Invalid dates do not change a game

- **WHEN** a user supplies an empty, impossible, before-2009, or more-than-one-day-future date
- **THEN** the action returns a descriptive validation error without writing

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

### Requirement: Calendar date persistence

The system SHALL persist original and corrected game dates as calendar dates without a time component. New file/upload instants MUST use their Asia/Seoul calendar date. Game screens MUST display only dates and admin/owner editing MUST accept date-only input.

#### Scenario: Ingestion and correction

- **WHEN** a replay is ingested and an administrator corrects its date
- **THEN** original/override values contain only YYYY-MM-DD and restoration returns the original date

### Requirement: Editable short game comment

The system SHALL support one game comment of at most 30 Unicode code points including every space. Admins/owners MUST be authorized for create/edit/clear at the server mutation boundary; viewers SHALL only read. The database MUST reject longer values and successful edits MUST share a transaction with their audit record.

#### Scenario: Exact boundary and spaces

- **WHEN** a comment contains 30 code points including leading/trailing spaces
- **THEN** it is stored unchanged, while a 31-code-point comment is rejected

#### Scenario: Clear or unauthorized edit

- **WHEN** an administrator submits empty input
- **THEN** the comment is cleared and the before/after change is audited
- **WHEN** a viewer attempts direct mutation
- **THEN** no comment or audit change occurs

### Requirement: Permanently delete a replay

Authorized users SHALL explicitly confirm permanent deletion. The service SHALL delete the game, participants and original Blob, preserve shared accounts and historical audits, audit deletion and invalidate affected reads. Only a unique stored replay path in the configured store MAY be deleted.

#### Scenario: Successful deletion

- **WHEN** a permitted user confirms and deletion succeeds
- **THEN** the game disappears from both lists, detail and aggregates and the same file can be registered anew

#### Scenario: Failure

- **WHEN** confirmation is missing, the path is unsafe or Blob deletion fails
- **THEN** the service does not commit database deletion or report success
