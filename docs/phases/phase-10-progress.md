# Phase 10 progress

Phase 10 is in progress. The backend can compose one authorized and rendered message in memory and prepare a Gmail send-only media upload. These modules have no route or worker entry point yet.

- Nodemailer generates CRLF-delimited MIME, encodes Unicode headers, includes Reply-To when supplied and deduplicates attachments by stable ID. It receives attachment bytes and has file and URL access disabled.
- The Gmail media upload uses the MIME bytes directly as `message/rfc822`. The builder checks the 25,000,000-byte attachment budget and measures the final MIME. The transport independently checks Gmail's discovery limit of 36,700,160 bytes before making a request. [Gmail API discovery](https://gmail.googleapis.com/$discovery/rest?version=v1) · [Upload guide](https://developers.google.com/workspace/gmail/api/guides/uploads)
- The Gmail request carries Bcc for envelope handling. Synthetic tests verify the outbound MIME only. Recipient-visible Bcc privacy still requires controlled provider acceptance. [Gmail send method](https://developers.google.com/workspace/gmail/api/reference/rest/v1/users.messages/send)
- The submission function makes one timed, redirect-disabled request. It records no data itself. The future caller must durably mark submission in progress before calling it, store a valid acceptance ID and preserve ambiguous results for review.
- Remaining work includes Redis and BullMQ, an authenticated worker operation, durable execution and usage records, recovery, mailbox exclusivity, launch and immutability, sender and attachment integration, test-send and progress screens, hosted migrations and acceptance. Phase 11 and public release remain out of scope.

## Verification

- PASS · Backend production compilation and 33 backend tests, including MIME encoding, attachment deduplication, unsafe-header rejection, final size validation and synthetic provider responses.
- UNVERIFIED · Actual Gmail delivery, delivered Bcc privacy, Redis/BullMQ, durable failure recovery, hosted database security and desktop/mobile acceptance. No campaign email was submitted.
