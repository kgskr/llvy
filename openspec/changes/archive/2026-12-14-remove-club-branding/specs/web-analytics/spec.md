## MODIFIED Requirements

### Requirement: Analytics endpoints bypass only the intended authentication boundary

The authentication Proxy matcher SHALL exclude `/_vercel/insights` and its descendants so requests can reach Vercel's Analytics handling without requiring an application session. Similar prefixes and other protected application or API paths SHALL retain their existing authentication requirements.

#### Scenario: Anonymous analytics traffic

- **WHEN** an unauthenticated browser requests `/_vercel/insights/script.js` or `/_vercel/insights/view`
- **THEN** the application authentication Proxy SHALL NOT intercept the request

#### Scenario: Similar prefixes remain protected

- **WHEN** a request targets `/_vercel/insights-private`, `/_vercel/other`, `/members`, or `/api/members`
- **THEN** the authentication Proxy SHALL still match the request
