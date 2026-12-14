## ADDED Requirements

### Requirement: Register and manage guest Riot accounts

Admins and owners SHALL be able to choose 게스트 when linking an unassigned Riot account even without registered members. Guests MUST be separate from pending accounts and members, preserve participant history, and support audited removal of guest status or conversion to a member link. Changes SHALL invalidate affected reads. Guest status and a member link MUST be mutually exclusive.

#### Scenario: Guest display

- **WHEN** a pending account is registered as a guest
- **THEN** it leaves the pending queue and shows its Riot nickname without a member link on game lists, game detail and recent team rosters

#### Scenario: Reclassification

- **WHEN** an administrator links a guest to a member or clears its designation
- **THEN** the former applies the member link to prior appearances and the latter returns the account to pending if it has active games

#### Scenario: Stale unlink

- **WHEN** an old member unlink request reaches an account now registered as a guest
- **THEN** the guest designation remains intact

#### Scenario: Restricted change

- **WHEN** an uploader or viewer attempts a guest assignment
- **THEN** the server prevents the change

### Requirement: Independently paginate registered guests

The admin page SHALL display all guest accounts below the unlinked Riot accounts in stable pages of ten with active game counts and a total. The three tables SHALL preserve each other's pages and clamp invalid or out-of-range requests.

#### Scenario: Navigate guests

- **WHEN** an administrator opens page two with eleven guests including an account with no active games
- **THEN** the remaining guest is shown, all eleven are counted and member and pending pages are preserved
