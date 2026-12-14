## MODIFIED Requirements

### Requirement: Change types identify documentation owners and targets

The documentation workflow SHALL map API and authorization changes, configuration and environment variables, execution and release commands, architecture and implementation status, and document additions or moves to their owning repository and affected documentation. The application, Worker and uploader SHALL retain usable local instructions without requiring sibling checkouts. Source contracts SHALL be updated before derived summaries or pinned consumer copies; unrelated application internals SHALL NOT be copied into the extension wiki.

#### Scenario: A desktop API contract changes

- **WHEN** a contributor changes the desktop API contract
- **THEN** the instructions identify the server OpenSpec and contract sources, the uploader's separately reviewed pinned copy, and the relevant wiki summaries
- **AND** schema or fixture availability is not assumed before implementation

#### Scenario: An execution setting changes

- **WHEN** a command or environment variable changes
- **THEN** the instructions identify the owning README or development/deployment guide, applicable example configuration, and affected wiki instructions
