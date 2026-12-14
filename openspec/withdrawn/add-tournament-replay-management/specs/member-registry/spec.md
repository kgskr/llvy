## MODIFIED Requirements

### Requirement: Active-game unlinked account queue

The system SHALL list/count unlinked Riot accounts if they participate in at least one non-excluded in-house or tournament game, including official games pending review and scrims. Game counts SHALL include only non-excluded records and SHALL distinguish in-house, official and scrim contexts so that this administrative eligibility expansion does not merge in-house member statistics. Each account SHALL appear once in the independently paginated queue. Existing administrator/owner linking authority and stable identity rules SHALL remain unchanged.

#### Scenario: Account only in excluded games

- **WHEN** all games containing an unlinked account are excluded
- **THEN** it is absent from the queue and total count until a game is restored

#### Scenario: Account appears only in a scrim

- **WHEN** an unknown Riot account participates only in a non-excluded scrim
- **THEN** an admin can find and link it through the existing account queue without creating an in-house game

#### Scenario: Official game awaits account linking

- **WHEN** an official replay is pending review because one account is unlinked
- **THEN** that account is available for linking and the review can be refreshed afterward without reuploading

#### Scenario: Account appears in multiple domains

- **WHEN** one unlinked account appears in in-house, official and scrim games
- **THEN** it appears once with separate non-excluded context counts and does not change existing in-house statistical scope
