## MODIFIED Requirements

### Requirement: Sessions are server-stored independently revocable and bounded

The system SHALL issue a new v5 signed cookie containing only a cryptographically random session reference and lifecycle metadata. The reference SHALL contain at least 256 bits of randomness and only its hash SHALL be persisted. The cookie SHALL be HttpOnly, Secure in production, SameSite=Lax and Path=/. The database session SHALL identify the login account and authenticated guild, have a maximum absolute lifetime of 30 days and support revocation. Cookies SHALL NOT contain Discord tokens, profile data or authoritative role claims. Legacy v4 and older sessions SHALL be rejected. AUTH_SECRET rotation SHALL invalidate all existing cookies. User OAuth token expiry or Discord app disconnection alone SHALL NOT invalidate an already issued application session.

#### Scenario: Legacy forged expired or revoked session

- **WHEN** a caller presents a legacy, tampered, expired, unknown or database-revoked session cookie
- **THEN** the request SHALL be unauthenticated regardless of route-level optimistic checks

#### Scenario: Guild setting or signing secret changes

- **WHEN** DISCORD_GUILD_ID no longer matches the session's admitted guild or AUTH_SECRET changes
- **THEN** the old session SHALL NOT grant protected access without a new eligible login

### Requirement: Membership lookup results have version protection without user tokens

Session storage SHALL NOT contain user access/refresh tokens, provider token ciphertext, provider-expiry fields or refresh leases. Login, administrator grant and scheduled membership reconciliation SHALL use the configured server bot token and stable verified/persisted Discord account ID independently of individual sessions. Membership results SHALL be stored per account and configured guild with version protection so an obsolete result cannot overwrite a newer account admission/denial decision. Result storage SHALL NOT reactivate revoked sessions or grants. External calls SHALL NOT hold database row locks through network waits.

#### Scenario: Scheduled check has no user token or session

- **WHEN** daily reconciliation checks a registered active account whose user token was discarded and which has no active application session
- **THEN** the bot SHALL perform membership lookup without user-token refresh or target re-login

#### Scenario: Obsolete response arrives

- **WHEN** an older positive or negative bot lookup completes after a newer admission/denial decision was stored
- **THEN** conditional storage SHALL reject the obsolete account-state update and SHALL NOT revive any revoked session or grant

#### Scenario: Bot token is rotated

- **WHEN** serving instances receive a valid replacement DISCORD_BOT_TOKEN
- **THEN** later permitted membership requests SHALL use it without replacing otherwise valid application session cookies or bypassing shared rate-limit waits
