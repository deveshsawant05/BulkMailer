# Phase 3 baseline and authentication audit

The approved starting point was clean local `main` at `9956efb`. Phase 2 recorded 17 passing backend tests on Windows and 18 on Debian. The [listener tests](../../backend/tests/server.test.cjs) produce one SIGINT handler test on Windows and two OS-signal tests on Linux, SIGINT and SIGTERM. The Windows test delivers SIGINT through IPC because Node's Windows `child.kill()` terminates the child. The separate Windows console smoke successfully delivered Ctrl+C to the compiled listener. The common backend tests passed on both platforms. The extra Linux test is expected and reflects real SIGTERM delivery.

| Boundary | Phase 2 baseline |
| --- | --- |
| Next.js proxy | Refreshes and checks Supabase sessions. Its broad auth prefix redirects signed-in visitors away from callbacks and recovery. Its redirects use the incoming URL. |
| App OAuth callback | Accepts unbounded callback parameters, uses the inbound origin or forwarded host, and appends the incoming destination. SEC-006 covers this boundary. |
| Password and signup actions | Interpret FormData with assertions and parse arbitrary signup metadata. Provider errors can reach UI and logs. SEC-007 covers validation. |
| OTP and recovery | OTP request can create users. Recovery and password update lack a verified recovery-specific context. |
| Dashboard, campaign and template actions | Independently call Supabase `getUser()` with duplicate helper implementations. Queries remain user-scoped under RLS. The campaign creation page has an existing user-scoped browser read. |
| Gmail sender routes | Separate authentication flow under the proxy with an additional `getUser()` check in its callback. Existing Gmail OAuth behavior and SEC-001 remain in Phase 5. |
| Express | Independently verifies bearer credentials with the configured Supabase project and returns an explicit user ID. The Phase 2 implementation checks for a permanent authenticated role and has no email confirmation requirement. |

The [Phase 3 brief](phase-3-requirements.md) is the approved scope. Preserve the existing database schema and preserve Gmail sender OAuth for Phase 5.
