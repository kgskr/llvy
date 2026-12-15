# production-build-verification Specification

## Purpose

Keep production build artifacts usable by the regression suite after framework upgrades.

## Requirements

### Requirement: Production module names support compiled regression tests

The production build SHALL preserve the export names used by the compiled desktop regression test. The test SHALL fail if it cannot uniquely identify the approval action or the connection page.

#### Scenario: Verify a production build after upgrading Next.js

- **WHEN** the desktop build test loads the production server chunks
- **THEN** it identifies exactly one approval action and one connection page and executes the form submission checks using those compiled modules
