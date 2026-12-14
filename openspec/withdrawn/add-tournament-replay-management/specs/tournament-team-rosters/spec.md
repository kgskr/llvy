## ADDED Requirements

### Requirement: Validate explicitly requested roster versions

Tournament team detail SHALL validate every explicitly supplied roster identifier, including an empty string, before a roster UUID query. An invalid identifier SHALL return not found rather than a database error. Omitting the identifier SHALL select the current roster, and a valid roster identifier SHALL remain restricted to the requested team while allowing its historical versions.

#### Scenario: Empty or malformed roster identifier

- **WHEN** a team detail request supplies an empty or malformed roster identifier
- **THEN** it SHALL return not found without issuing an invalid UUID query

#### Scenario: Current and historical roster selection

- **WHEN** a team detail request omits the roster identifier or supplies a valid identifier for that team's current or historical roster
- **THEN** it SHALL show the current roster when omitted and the explicitly selected roster otherwise
