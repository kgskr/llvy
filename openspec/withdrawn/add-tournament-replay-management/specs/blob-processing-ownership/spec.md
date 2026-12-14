## ADDED Requirements

### Requirement: Preserve canonical replay Blobs across all game domains

Every cleanup or outcome-recovery path SHALL use shared ownership checks covering both in-house and tournament games, including pending-review, confirmed and excluded records. Existing exact reserved store/path validation, current-authority checks, cleanup claims and writer coordination SHALL remain effective. A canonical Blob MUST NOT be deleted because its owner is absent from the in-house games table or because the caller lost a commit response. Only an unowned exact object belonging to the current authorized reservation SHALL be eligible for deletion.

#### Scenario: Tournament game still awaits review

- **WHEN** maintenance encounters an expired binding whose exact Blob belongs to a pending-review tournament game
- **THEN** it preserves the Blob while reconciling the binding under the existing lifecycle rules

#### Scenario: Duplicate upload across domains

- **WHEN** a new reserved Blob duplicates an existing canonical tournament replay during an in-house upload
- **THEN** only the unowned newly reserved Blob is eligible for cleanup and the canonical original remains intact

#### Scenario: Commit response is lost

- **WHEN** tournament persistence commits but the response is lost before the client sees success
- **THEN** recovery checks committed ownership and cleanup does not delete the committed replay

#### Scenario: Cleanup races tournament persistence

- **WHEN** cleanup and a tournament writer compete over one reserved object
- **THEN** the existing claim/lock protocol yields one valid outcome without a committed game referencing a deleted Blob
