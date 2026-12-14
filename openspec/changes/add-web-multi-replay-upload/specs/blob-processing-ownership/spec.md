## MODIFIED Requirements

### Requirement: Bound upload reservations with shared budgets

The system SHALL default to unlimited account and global reservations on web and desktop without reading or debiting quota counters. Only UPLOAD_QUOTA_ENABLED=true SHALL enable shared fixed 24-hour windows of 60 reservations per account and 200 globally across logins. When enabled, PostgreSQL SHALL debit both counters atomically with reservation creation, preserve unexpired counters and reject exhaustion with HTTP 429 without debiting either counter. Abandoned reservations consume enabled quota.

#### Scenario: Unlimited reservations

- **WHEN** both stored counters are exhausted and the switch is absent or false
- **THEN** authorized web and desktop reservations succeed without modifying either counter and the web form displays unlimited uploads

#### Scenario: Exhausted reservation budget

- **WHEN** quotas are enabled and either the account or global reservation budget is exhausted
- **THEN** `/api/uploads` returns HTTP 429 without creating a pending-upload row

#### Scenario: Sixtieth reservation is allowed and the next is rejected

- **WHEN** quotas are enabled and an account has consumed 59 reservations in its current window and global capacity remains available
- **THEN** its 60th reservation is allowed and a 61st reservation in that window is rejected with HTTP 429 without consuming counters

#### Scenario: Global capacity is exhausted first

- **WHEN** quotas are enabled and the application's current window has consumed 200 reservations while the requesting account has consumed fewer than 60
- **THEN** another reservation is rejected with HTTP 429 without consuming the account counter or creating a pending upload

#### Scenario: Account limit rises during an existing window

- **WHEN** quotas are enabled and the account limit rises from 30 to 60 and the global limit rises from 50 to 200 while an account has consumed ten reservations in its unexpired window
- **THEN** the existing count and reset time remain intact and up to fifty additional reservations are possible subject to the global limit

#### Scenario: Multiple browser batches and desktop share the allowance

- **WHEN** quotas are enabled and an account has consumed ten desktop reservations and then uploads five ten-file browser batches in the same account window with sufficient global capacity
- **THEN** the account has consumed 60 reservations and another reservation through either channel is rejected until its account window resets
