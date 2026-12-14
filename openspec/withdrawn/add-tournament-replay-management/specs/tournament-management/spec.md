## ADDED Requirements

### Requirement: Preserve tournament form inputs after rejected saves

Tournament creation and editing forms SHALL retain entered name, dates and status when a server validation error rejects the save. The error SHALL remain visible so the operator can correct only the invalid field and resubmit.

#### Scenario: Invalid tournament date range

- **WHEN** an operator submits an end date earlier than the start date in a new or existing tournament form
- **THEN** the error is displayed and all entered fields remain unchanged without requiring the operator to re-enter them

### Requirement: Refresh tournament form inputs after successful saves

After successful creation, the tournament form SHALL return its name and dates to empty values and its status to preparing. After successful editing, it SHALL show the saved server values even if those values equal the previous initial values. Success feedback and the saved-item link SHALL remain visible after refreshing the inputs.

#### Scenario: Create another tournament after success

- **WHEN** an operator successfully creates a tournament
- **THEN** the creation form is cleared for a new tournament, retains success feedback and cannot submit the previous tournament again without entering required fields

#### Scenario: Saved name preserves entered whitespace

- **WHEN** an operator successfully saves a valid name containing leading or repeated spaces
- **THEN** the input displays the stored name including those spaces; input refresh does not introduce whitespace normalization
