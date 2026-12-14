## ADDED Requirements

### Requirement: In-house games are the only replay destination

The service SHALL accept only in-house replay submissions. It SHALL expose no tournament or scrim navigation, administration, upload or review endpoints. Web and desktop submissions SHALL share one content identity per replay, including excluded games.

#### Scenario: Retired routes cannot register games

- **WHEN** an authenticated owner visits a former tournament page or calls its upload, status or processing route
- **THEN** the route returns 404 and creates no reservation, game or upload authorization

#### Scenario: No competition controls remain

- **WHEN** a viewer, uploader, administrator or owner opens their available navigation and management views
- **THEN** no competition or roster controls are offered and the usual role restrictions on in-house games remain in force

#### Scenario: Concurrent uploads retain a single original

- **WHEN** web and desktop submissions race to store identical replay content
- **THEN** both resolve to the same game and cleanup preserves its original Blob

#### Scenario: An excluded game retains its identity

- **WHEN** a replay matching an excluded game is resubmitted or its original URL is encountered during cleanup
- **THEN** no second game is stored and the original remains intact
