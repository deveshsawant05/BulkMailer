# Security requirements

The [security register](SECURITY_FINDINGS.md) tracks evidence and release blockers. Use applicable [OWASP ASVS 5.0 Level 2](https://asvs.owasp.org/) requirements as verification targets and the [OWASP Cheat Sheet Series](https://cheatsheetseries.owasp.org/) for implementation guidance. An assessment or certification has not been completed.

- Treat browser input, provider payloads, and forwarded headers as untrusted. Verify session identity and per-operation ownership on the server. Keep database grants least-privileged and maintain RLS as an independent control.
- Keep public Supabase configuration distinct from private OAuth credentials. Verify the actual key class privately before building. Keep confidential values server-only and out of props, responses, logs, fixtures, and Git history.
- Bind OAuth requests to the initiating session, validate callback destinations and provider data, and protect stored tokens with authenticated encryption. Treat stored HTML as untrusted and isolate previews from application privileges. Consult the register for current gaps.
- Future workers must use approved backend interfaces and narrowly scoped capabilities. Keep job inputs, credentials, logs, and failure results within their intended trust boundaries.
- Use synthetic fixtures and disposable resources. Audit dependencies, verify new transitive packages, pin CI actions, and run repository-wide secret scanning.
- If exposure is suspected, contain affected outputs, preserve redacted evidence, identify other credential consumers, and coordinate authorized replacement or revocation with the owner. Verify remediation before release.
