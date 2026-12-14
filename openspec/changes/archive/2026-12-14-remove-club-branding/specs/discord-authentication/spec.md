## MODIFIED Requirements

### Requirement: Login entry follows Discord branding

The login page SHALL display a large, centered `전적 관리` heading without a secondary title or introductory sentence. It SHALL display a button labelled `Discord로 시작하기`, using the Blurple gradient and rounded shape from Discord's official Social SDK branding guide and its official white symbol with the original geometry, color and aspect ratio. The button SHALL provide spacing around the symbol and text, a minimum 48px target height and a visible keyboard focus indicator. The decorative symbol SHALL be hidden from assistive technology and rendered without an external image request.

#### Scenario: Visitor starts Discord login

- **WHEN** an unauthenticated visitor opens the login page and activates the branded button by pointer or keyboard
- **THEN** the existing GET form SHALL submit to `/api/auth/discord` with the sanitized internal `redirectTo`, and the button's accessible name SHALL be `Discord로 시작하기`

### Requirement: Login page provides a configurable main signup link

Only when configured with a valid signup URL, the login page SHALL display a `가입하기` link below the Discord login button, separated by vertical spacing and the centered text `아직 모임원이 아니라면?` with thin decorative lines on both sides. It SHALL use a complementary outlined style without Discord branding, provide a visible keyboard focus indicator and navigate in the same tab. The server SHALL read `MAIN_SIGNUP_URL` at render time and accept only a trimmed absolute HTTP(S) URL containing no username or password.

#### Scenario: Default signup destination

- **WHEN** `MAIN_SIGNUP_URL` is absent, blank, malformed, uses a non-HTTP(S) scheme or contains credentials
- **THEN** the signup link and divider SHALL be absent and the login page SHALL remain available

#### Scenario: Configured signup destination

- **WHEN** `MAIN_SIGNUP_URL` contains a valid absolute HTTP(S) URL without credentials
- **THEN** activating `가입하기` SHALL navigate to that URL without submitting the Discord login form
