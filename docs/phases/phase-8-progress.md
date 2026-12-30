# Phase 8 progress

Phase 8 is in progress. Phase 7 remains the latest accepted development phase.

## Local foundations

- Attachment metadata accepts a display filename and an optional slash-separated folder path ending in the same filename. It preserves spelling and rejects traversal components, control characters, and unsafe separators.
- The initial byte validator accepts PDF header and trailer framing, UTF-8 TXT and CSV, and fully decodable single-image PNG and JPEG. Office and archive formats still require a safe validation policy and implementation. File framing and decoding provide format checks. Malware detection remains an open public-release requirement.
- Free attachment limits use decimal units of 10,000,000 bytes per file and 250,000,000 bytes per account. The account constant still needs transactional enforcement. Template images retain their separate allowance.
- Filename resolution splits on semicolons, checks the exact token before trimming separator whitespace, and uses case-sensitive literal names and full relative paths. It reports missing, ambiguous and unavailable candidates. Persisted manual and automatic selection still need to use attachment IDs in the existing campaign-recipient join.
- Size estimates count each available common or selected file once per recipient, including Base64 padding and MIME line breaks. MIME headers, boundaries, message content and provider transport encoding remain outside this estimate.

Google's Gmail API discovery document gives the `users.messages.send` media upload a maximum of 36,700,160 bytes. AWS documents a 40 MB message limit for SES v2 and SMTP after Base64 encoding. Both limits apply at the provider boundary. [Gmail API discovery](https://gmail.googleapis.com/$discovery/rest?version=v1) · [SES quotas](https://docs.aws.amazon.com/ses/latest/dg/quotas.html)

## Acceptance status

| Check | Status and evidence |
| --- | --- |
| Backend build, lint and formatting | PASS locally. |
| Backend automated suite | PASS, 29 tests. Four new tests cover input/byte validation, exact filename and folder matching, and deduplicated encoded size estimates. |
| AWS preflight | The management identity resolved. Cost Explorer returned historical credits applied. Current credit balance and expected attachment charges remain unverified. |
| S3 and Supabase | Bucket provisioning, live S3 acceptance and hosted migration and isolation checks remain outstanding. |
| Campaign workflow | Uploads, transactional storage accounting, retryable cleanup, stable persisted mapping, preview/download, workbook integration and immutability enforcement remain outstanding. |
| Visual and cross-service acceptance | Desktop and mobile rendered evidence and full integration regression are outstanding. |

The abandoned-draft retention interval remains an owner decision. Future lifecycle work must protect scheduled and active campaigns, track the approved retention interval from terminal completion, and retain historical metadata when bytes expire.
