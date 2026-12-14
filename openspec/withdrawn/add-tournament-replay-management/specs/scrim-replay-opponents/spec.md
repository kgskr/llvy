## ADDED Requirements

### Requirement: Represent a scrim opponent only as a game side

For a scrim the system SHALL permit two registered teams from the same tournament or one such registered team and one side selected as `스크림 대항팀`. The opponent side SHALL have no registered team or roster ID and MUST NOT create a team, roster, captain, position assignment or member-comment record. Official games and scrims with two unregistered opponent sides SHALL reject this selection.

#### Scenario: Register a scrim against an ad hoc opponent

- **WHEN** an uploader selects a registered blue team and `스크림 대항팀` for red
- **THEN** the game retains that red-side label without creating or requiring an opponent team record

#### Scenario: Two registered teams practice

- **WHEN** two distinct registered teams in the same tournament are selected for a scrim
- **THEN** both team IDs are retained and the game is classified as scrim rather than official

### Requirement: Resolve actual scrim participants through existing account links

Scrim participants SHALL come from the replay. Account resolution SHALL reuse stable PUUID and supported legacy identity rules. A participant with a currently linked account SHALL display the member name; an unregistered or unlinked account SHALL display its full Riot ID, or the available legacy account name if no tag exists. Unknown identities SHALL be stored as unlinked Riot accounts without creating members or guessing links from similar names. Registered-team and opponent sides SHALL use the same display rules.

#### Scenario: Mixed registered and unknown accounts

- **WHEN** a scrim opponent contains linked members and unregistered accounts
- **THEN** linked members display member names and the others display Riot IDs while every actual participant remains stored

#### Scenario: Linked alternate account

- **WHEN** a participant uses an alternate Riot account already linked to a member
- **THEN** that member is displayed without requiring the alternate account in a separate opponent roster

### Requirement: Register valid scrims without roster approval

After validating a supported five-versus-five replay, tournament, side selection and game date, the system SHALL store a scrim as confirmed without a manual approval step. It MUST NOT require a pre-registered five-member opponent roster or block registration because accounts are unknown/unlinked or actual participants differ from a registered team's current roster. Actual replay positions SHALL remain separate from registered positions.

#### Scenario: Unknown opponents and substituted practice players

- **WHEN** an otherwise valid scrim contains unknown accounts and practice players differing from the current registered roster
- **THEN** it registers successfully and does not enter a roster-review queue

### Requirement: Refresh displayed scrim identities without changing the matchup

Linking, unlinking, renaming or deleting a member SHALL refresh scrim display names and affected caches using current account links. Stored replay account IDs, actual sides, selected team IDs and ingestion snapshots SHALL remain intact. This display update MUST NOT reassign confirmed official-game attribution.

#### Scenario: Link an initially unknown opponent later

- **WHEN** an admin links an unlinked scrim account to a member
- **THEN** the scrim displays that member without reuploading, while the selected teams and original participant record remain unchanged
