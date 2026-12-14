# Proposal

## Why

A reusable deployment must not advertise a particular club or direct visitors to its signup page.

## What Changes

Remove club assets, deployment references and defaults. **BREAKING** Replace private namespaces and the candidate desktop client ID. Require fresh authentication.

## Capabilities

### New Capabilities

- neutral-deployment: independent installation defaults.

### Modified Capabilities

- discord-authentication: generic login and optional signup.
- discord-session-authorization, login-account-administration, documentation-maintenance, web-analytics, uploader-repository-boundaries: neutral service references.

## Impact

Web UI, database migrations, Redis, desktop contract, tooling, examples and notices.
