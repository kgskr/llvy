# tournament-management Specification

## Purpose

Manage optional tournament dates, independent lifecycle states and authenticated, audited administration.

## Requirements

### Requirement: Manage tournaments with an optional end date

The system SHALL allow current admins and owners to create and edit a tournament with a nonblank name of at most 100 Unicode code points, a required Asia/Seoul calendar start date and an optional calendar end date. An absent end date SHALL persist as NULL. A supplied end date MUST be on or after the start date. Adding, changing and clearing the end date SHALL be supported.

#### Scenario: Create with no known end date

- **WHEN** an admin submits a valid name and start date without an end date
- **THEN** a tournament is created with a NULL end date and displays `종료일 미정`

#### Scenario: Add or clear an end date

- **WHEN** an owner adds a valid end date and later clears it
- **THEN** the date is stored and then returns to NULL without inventing a replacement

#### Scenario: Invalid period

- **WHEN** an end date precedes the start date or either supplied date is invalid
- **THEN** the mutation is rejected with no partial change or success audit

### Requirement: Keep tournament status independent of dates

Tournaments SHALL support preparing, ongoing, completed and cancelled states. Authorized operators SHALL change state explicitly. Completing a tournament MUST NOT require or automatically populate its end date, and the passage of a calendar date MUST NOT automatically change state. Changes SHALL preserve linked teams, roster versions and historical records.

#### Scenario: Finish while the end date is unknown

- **WHEN** an admin marks a tournament completed without entering an end date
- **THEN** its state is completed and its end date remains NULL

#### Scenario: Date passes without an operator transition

- **WHEN** the configured start or end date passes
- **THEN** the stored state remains unchanged

### Requirement: Provide authenticated tournament and team browsing

Authenticated viewer, uploader, admin and owner accounts SHALL be able to read tournament lists, details and team rosters. Lists SHALL use stable pagination of ten items, indicate name, period, state and team count, and support an empty state. Team members SHALL be loaded in batches rather than one query per team. Unknown identifiers SHALL return not found without unrelated records. Management-only comments MUST be absent from viewer/uploader data, HTML and caches.

#### Scenario: Browse without management authority

- **WHEN** a viewer opens a tournament
- **THEN** its teams, positions and captains are readable without management controls or private comments

#### Scenario: Empty and paginated lists

- **WHEN** there are zero or more than ten tournaments
- **THEN** the list shows an empty state or a stable ten-item page with navigation respectively

### Requirement: Protect and audit tournament administration

Tournament and team mutations SHALL independently require current admin or owner authority at the server boundary and share a transaction with the existing login-account-attributed audit record. A game-member identity or team-captain designation MUST NOT grant management authority. Cache invalidation SHALL follow successful mutations and linked member identity changes. Audit access SHALL retain its existing owner-only policy.

#### Scenario: Uploader invokes a team action directly

- **WHEN** an uploader or viewer invokes a create, edit, replace or archive action
- **THEN** no mutation or private management data is returned

#### Scenario: Audit failure

- **WHEN** an otherwise valid mutation cannot append its audit record
- **THEN** the mutation rolls back in full

#### Scenario: Authority revoked before commit

- **WHEN** administrative authority is revoked before the protected mutation obtains its current-authority lock
- **THEN** the mutation is rejected without committing a stale authorized write

### Requirement: Archive without erasing tournament history

Admins and owners SHALL be able to archive and restore tournaments and teams. Archived records SHALL leave default lists while remaining available through historical references and authorized detail views. Archival SHALL preserve roster versions and all associated records. Archived records SHALL reject management changes other than restoration. The initial UI SHALL NOT provide destructive deletion.

#### Scenario: Archive a team with prior rosters

- **WHEN** an admin archives and later restores a team
- **THEN** its prior roster versions remain intact and it returns to the default list after restoration
