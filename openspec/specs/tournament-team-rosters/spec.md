# tournament-team-rosters Specification

## Purpose

Preserve complete five-position tournament rosters, immutable history, captains and management-only member comments.

## Requirements

### Requirement: Register a complete five-member team atomically

Only current admins and owners SHALL register a team. Each team SHALL have its own UUID and belong to one tournament. Registration MUST atomically persist a nonblank team name of at most 100 Unicode code points, exactly five distinct existing game members, exactly one member in each of TOP/JUNGLE/MIDDLE/BOTTOM/UTILITY and exactly one captain chosen from those five. The system MUST NOT persist a draft team or a partially populated roster. Team names SHALL NOT identify or merge teams across tournaments.

#### Scenario: Register all five members

- **WHEN** an admin submits five distinct members, all five positions and a captain among them
- **THEN** the team, complete roster, captain reference and audit are committed together

#### Scenario: Incomplete or invalid roster

- **WHEN** a request contains four or six members, a duplicate member within the same roster, a missing or duplicate position, an unknown member or an outside captain
- **THEN** no team or partial roster is committed

### Requirement: Permit membership in multiple teams of one tournament

The system SHALL allow the same game member in multiple teams of the same tournament and across different tournaments. It MUST NOT implement a tournament-wide unique member constraint or reject registration because a member already belongs to another team. Teams SHALL be newly created for each tournament rather than reusing a permanent team record.

#### Scenario: Register an already participating member

- **WHEN** an admin creates or edits a team using a member already registered on another team in that tournament
- **THEN** the operation succeeds if the submitted team itself is a valid five-member roster

### Requirement: Replace rosters while retaining five members and history

Admins and owners SHALL be able to replace members and change positions or captain after registration, including while the tournament is ongoing. Each successful change SHALL produce a complete immutable roster version and atomically switch the team's current version. Existing versions and historical game references MUST remain unchanged. Removal of the captain MUST include selecting a new captain from the resulting five. The submitted team revision SHALL be checked under a lock to reject stale concurrent changes.

#### Scenario: Replace a captain during the tournament

- **WHEN** an admin replaces the captain and selects another resulting member as captain
- **THEN** a new five-member roster version becomes current and the previous roster remains available

#### Scenario: Concurrent replacements

- **WHEN** two admins submit replacements against the same revision
- **THEN** at most one succeeds and the other receives a conflict requiring a refreshed roster

#### Scenario: Register an older game later

- **WHEN** a later replay workflow requests a prior roster version after replacements
- **THEN** that complete version remains identifiable without reconstructing it from the current roster

### Requirement: Store private member comments of at most one hundred characters

Each roster member SHALL support one plain-text comment of at most 100 Unicode code points, counting whitespace and line breaks. Precomposed Hangul syllables SHALL each count as one. Application and database limits MUST agree and MUST NOT apply a 100-byte limit. Empty input SHALL clear the comment; NUL and malformed Unicode SHALL be rejected. Only current admins and owners SHALL read or mutate these comments. A replacement member MUST NOT inherit the previous occupant's comment automatically.

#### Scenario: Korean comment boundary

- **WHEN** an admin saves 100 precomposed Hangul characters and then attempts 101
- **THEN** the first value is preserved and the second is rejected without truncation

#### Scenario: Replacement comment

- **WHEN** a different member replaces a roster occupant
- **THEN** the new member starts without the old occupant's comment unless the operator explicitly enters a new value

#### Scenario: Private comment and warm cache

- **WHEN** a viewer or uploader reads a roster after an admin has warmed its cache
- **THEN** no comment is present in the returned data or rendered page

### Requirement: Preserve roster snapshots when members are deleted

Existing protected member deletion SHALL continue to delete the member and detach Riot accounts without modifying login-account authority. Roster member references SHALL become NULL while their five-slot structure, original member UUID/name snapshots and existing game references remain preserved. The UI SHALL identify a deleted member rather than silently replacing it. Every newly submitted roster MUST again contain five valid existing members.

#### Scenario: Delete a member referenced by roster history

- **WHEN** an admin deletes a member who appears in current and prior roster versions
- **THEN** those slots and snapshots remain readable, live references are cleared and no past game is reassigned
