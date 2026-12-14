## ADDED Requirements

### Requirement: Retry rolled-back official confirmation transactions

Official confirmation SHALL make at most three total transaction attempts, retrying only PostgreSQL deadlock or serialization failures that guarantee rollback. Each attempt SHALL revalidate current authority, revision and participant attribution. Unknown commit outcomes and other errors MUST NOT be retried. Successful retries SHALL commit one confirmation revision and audit with consistent participant attribution.

#### Scenario: Confirmation deadlocks with in-house ingestion

- **WHEN** ingestion and confirmation lock shared accounts in opposite orders and PostgreSQL aborts confirmation
- **THEN** confirmation retries after rollback and both valid operations can complete without duplicate confirmation audit or partial attribution

#### Scenario: Confirmation succeeds after one rolled-back attempt

- **WHEN** an official confirmation's first transaction reports a confirmed deadlock or serialization rollback and the next attempt remains authorized and valid
- **THEN** the retry SHALL persist exactly one confirmation revision, one confirmation audit and a complete consistent participant attribution

### Requirement: Separate ingestion identity from official confirmation attribution

The system SHALL preserve initial ingestion identity separately from official confirmation's member and roster attribution. Reopening or correcting a game SHALL clear confirmation attribution without changing ingestion identity, original account identity or replay statistics. Reconfirmation SHALL recompute and validate attribution. Unknown initial identities in legacy rows MUST NOT be reconstructed from current links or later confirmation.

#### Scenario: Correct an official game into a scrim

- **WHEN** an admin changes a confirmed or pending official game into a scrim
- **THEN** no official roster-member attribution remains, ingestion identity stays unchanged, and display uses current account links

#### Scenario: Reconfirm after correction

- **WHEN** a reopened official game is confirmed again
- **THEN** its new attribution matches the validated roster and current links independently of ingestion identity

### Requirement: Preserve management feedback and explicit team selection

Successful team and game feedback SHALL survive revision-driven form replacement. Switching a scrim opponent into official mode SHALL require explicit registered-team selection. Correction forms SHALL display referenced archived teams and rosters with restoration guidance without silently selecting another team or permitting archived-team writes.

#### Scenario: Save a new roster revision

- **WHEN** a successful save refreshes the roster form
- **THEN** it reflects the new revision and the success message remains visible

#### Scenario: Change scrim mode into official

- **WHEN** an opponent side is selected and the form changes to official mode
- **THEN** that side becomes an empty registered-team selection requiring a valid team and roster

#### Scenario: Correct a game whose team was archived

- **WHEN** an admin opens its correction form
- **THEN** the archived team and roster remain visible with guidance to restore before submitting

### Requirement: Retain tournament context throughout upload auditing

Reservation, failed-processing and expiration audit SHALL retain game domain and tournament ID from the validated reservation even when no game committed and the pending row was removed.

#### Scenario: Expired tournament reservation has no game

- **WHEN** maintenance removes an expired tournament reservation
- **THEN** its audit still identifies the tournament and failure without fabricating a game ID

### Requirement: Store tournament games separately from in-house games

The system SHALL store tournament games and their participants in dedicated tables with a required tournament ID and an official or scrim kind. It SHALL reuse replay parsing and stable Riot-account identities. Each game and its participants, global hash ownership, upload outcome and success audit MUST commit atomically. Existing in-house lists and member champion, position and relationship aggregates MUST NOT include tournament or scrim rows.

#### Scenario: Store a tournament replay

- **WHEN** a supported tournament replay is ingested successfully
- **THEN** it exists in the tournament domain with all participants and changes no in-house game count or aggregate

#### Scenario: Participant storage fails

- **WHEN** any participant, ownership or success-audit write fails
- **THEN** no partial game, participant set or global hash claim is committed

### Requirement: Bind official games to explicitly selected teams and roster versions

Official games SHALL require two distinct registered team IDs from the selected tournament and complete roster versions belonging to those teams. The system MUST NOT infer team identity solely from participants or prohibit a member from being registered on multiple teams. Replay side values and team UUIDs SHALL remain separate. Original actual positions SHALL NOT be replaced by roster positions.

#### Scenario: Player belongs to multiple registered teams

- **WHEN** an uploader selects two valid teams while some members also belong to other teams
- **THEN** the selected team IDs determine the intended matchup and no tournament-wide membership restriction is applied

#### Scenario: Upload after a roster replacement

- **WHEN** an older replay is registered after members were replaced
- **THEN** its earlier complete roster version can be selected without changing the current roster

#### Scenario: Foreign team or roster

- **WHEN** a request includes a team from another tournament or a roster from another team
- **THEN** the request is rejected without a partially saved matchup

### Requirement: Review official games and freeze confirmed attribution

Parsed official games SHALL enter pending_review. Only current admins and owners SHALL confirm them after resolving account links, team/side assignment, roster versions and date. Confirmation MUST verify five actual players on each side, agreement with the selected roster members and no repeated member across both actual sides. Actual off-role play SHALL NOT itself block confirmation. Confirmation SHALL preserve roster references and member/team snapshots. Later roster or account-link changes MUST NOT silently reassign confirmed official participation. Corrections SHALL return the game to review with an audit reason before reconfirmation.

#### Scenario: Unlinked official participant

- **WHEN** a participant cannot be matched to a selected roster member
- **THEN** the stored replay remains pending review with a reason and contributes to no confirmed statistics

#### Scenario: Confirm and later replace a team member

- **WHEN** a valid official game is confirmed and a team member is later replaced
- **THEN** the confirmed game keeps its original roster and participant attribution

#### Scenario: Correct an official matchup

- **WHEN** an admin reopens a confirmed game with a correction reason
- **THEN** it leaves confirmed statistics until its corrected team/date/roster mapping is validated and reconfirmed

### Requirement: Respect optional tournament dates and late submissions

The system SHALL accept an explicit game calendar date and preserve the replay's original inferred date and source separately. Official dates MUST be on or after the tournament start and, only when an end date exists, on or before that end. Completed tournaments SHALL accept late submissions of eligible games. Scrims SHALL permit pre-tournament dates under the existing general date validity rules. Cancelled or archived tournaments and archived selected teams SHALL reject new submissions. Period changes MUST NOT silently invalidate non-excluded confirmed official games.

#### Scenario: No end date and a late upload

- **WHEN** a completed tournament has no end date and a valid official replay is uploaded later
- **THEN** no artificial end date or upload-time deadline is imposed

#### Scenario: Practice before the start

- **WHEN** a scrim has a valid date before the tournament starts
- **THEN** its registration is allowed

#### Scenario: Shrink a period across a confirmed game

- **WHEN** an admin changes the tournament period so a non-excluded confirmed official game falls outside it
- **THEN** the period change is rejected with guidance to correct the conflicting game first

### Requirement: Provide separate official and scrim views with scoped authority

Authenticated users SHALL read confirmed non-excluded official and scrim games in separate tournament tabs, with stable ten-game pagination and batch participant retrieval. Pending official games SHALL be visible only in administrator review views and their submitter's own results. Uploader/admin/owner SHALL submit replays; only admin/owner SHALL confirm, correct, exclude or restore records. Exclusion SHALL retain participants, hashes and Blobs. Private comments, raw replay objects and PUUIDs MUST NOT enter general viewer DTOs. Cache keys and invalidation SHALL include tournament, kind, state and relevant identities.

#### Scenario: Uploader submits and tries to confirm

- **WHEN** an uploader successfully submits an official replay and directly calls confirmation
- **THEN** submission remains readable in its own result but confirmation is denied

#### Scenario: Exclude and restore

- **WHEN** an admin excludes and then restores a confirmed game
- **THEN** its separate list/statistics omit and then include it without deleting its canonical replay or changing in-house statistics

### Requirement: Preserve the upload destination after reauthentication

The upload form SHALL preserve its destination in the re-login return URL. An official or scrim upload SHALL return to the same tournament's upload page, while an in-house upload SHALL return to `/upload`. Reauthentication SHALL NOT automatically submit files or restore the transient selection and results; tournament game information and files must be selected again.

#### Scenario: Session expires during a tournament upload

- **WHEN** an official or scrim upload reports an expired login and the uploader follows its re-login link
- **THEN** the return URL points to `/tournaments/{id}/upload` for that tournament instead of the in-house upload page

#### Scenario: Session expires during an in-house upload

- **WHEN** an in-house upload reports an expired login
- **THEN** its re-login link retains `/upload` as the return URL

### Requirement: Revalidate the tournament period when restoring an official game

Restoring an excluded confirmed official game SHALL validate its date against the current tournament period under the same tournament lock used by period edits and confirmation. An invalid restoration MUST leave the game excluded and provide guidance to correct its date through review. Restoration MUST preserve previously confirmed identity attribution rather than remapping current account links.

#### Scenario: Period changes while the game is excluded

- **WHEN** an admin excludes an official game, shortens the tournament period past that game's date and attempts restoration
- **THEN** restoration is rejected and the game remains absent from confirmed lists and statistics

#### Scenario: Restoration races a period edit

- **WHEN** restoration and a conflicting period edit execute concurrently
- **THEN** at most one incompatible mutation commits and no active confirmed game falls outside the resulting period

### Requirement: Preserve domain-aware administrative audit data

Tournament mutations and replay outcomes SHALL retain the verified actor and atomic audit semantics. Audit types, storage allowlists and owner-only read DTOs SHALL preserve game domain, tournament identity, changed management fields and correction reasons. Existing events without a game domain SHALL retain their in-house interpretation. The owner audit page SHALL resolve existence and links against the correct game domain, without fabricating in-house links for tournament IDs.

#### Scenario: Owner follows a tournament upload audit

- **WHEN** an owner reads a persisted tournament replay audit after its pending reservation was cleaned
- **THEN** the event retains its submitting identity and domain and links to the actual tournament game

#### Scenario: Administrative values survive audit readback

- **WHEN** a tournament period, team roster or official review state is changed
- **THEN** the stored audit and owner view retain the relevant before/after values and reason without exposing private data to other roles

### Requirement: Explain rejected tournament upload context

Tournament reservation input validation failures SHALL display the server validation explanation and direct the operator to choose corrected match information. The queue SHALL NOT offer retry or continuation with the rejected immutable context. Confirmed prior results and unknown-outcome guidance SHALL remain visible until the operator navigates away.

#### Scenario: Official date is outside the tournament period

- **WHEN** reservation rejects an official match date outside the tournament period
- **THEN** the operator sees the date error and a match-information correction path, no Blob transfer occurs, and remaining files are not reserved with that context
