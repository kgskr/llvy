## MODIFIED Requirements

### Requirement: Bound upload reservations with shared budgets

The system SHALL atomically consume Postgres reservation counters for the current login account and the whole application before creating an upload binding. Defaults SHALL permit 60 reservations per account and 200 application-wide per 24-hour fixed window. An exhausted budget SHALL return HTTP 429. Abandoned uploads SHALL still consume reservations; a rejected budget transaction SHALL consume none. Repeated logins SHALL share the same account allowance while the global counter remains shared. Browser and desktop reservations SHALL consume the same account and global counters. Raising both limits SHALL preserve existing counts and reset timestamps without granting a new window or a separate per-channel allowance.

#### Scenario: Exhausted reservation budget

- **WHEN** either the account or global reservation budget is exhausted
- **THEN** `/api/uploads` returns HTTP 429 without creating a pending-upload row

#### Scenario: Sixtieth reservation is allowed and the next is rejected

- **WHEN** an account has consumed 59 reservations in its current window and global capacity remains available
- **THEN** its 60th reservation is allowed and a 61st reservation in that window is rejected with HTTP 429 without consuming counters

#### Scenario: Global capacity is exhausted first

- **WHEN** the application's current window has consumed 200 reservations while the requesting account has consumed fewer than 60
- **THEN** another reservation is rejected with HTTP 429 without consuming the account counter or creating a pending upload

#### Scenario: Account limit rises during an existing window

- **WHEN** the account limit rises from 30 to 60 and the global limit rises from 50 to 200 while an account has consumed ten reservations in its unexpired window
- **THEN** the existing count and reset time remain intact and up to fifty additional reservations are possible subject to the global limit

#### Scenario: Multiple browser batches and desktop share the allowance

- **WHEN** an account has consumed ten desktop reservations and then uploads five ten-file browser batches in the same account window with sufficient global capacity
- **THEN** the account has consumed 60 reservations and another reservation through either channel is rejected until its account window resets
