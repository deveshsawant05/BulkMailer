# Phase 6 development acceptance

The owner accepted the implementation and initial evidence at `1c03a47`. The main hardening checkpoint is `b0b2afb`. The acceptance checkpoint adds inert visual image inspection and the final verification record. Phase 7 and the comprehensive authenticated redesign remain deferred.

## SEC-002

| Rendering path | Verification |
| --- | --- |
| Personal and shared thumbnails and previews | Chromium rendered formatted fixture content in sandboxed documents. Script markers stayed unset, the preview could not read the parent document or local storage, and the parent URL stayed on the app. Managed CloudFront image requests were allowed. A third-party image, nested frame and CSS resource stayed blocked by default. |
| Tiptap and signatures | Chromium paste and signature insertion preserved emphasis and excluded script, event-handler, unsafe image and SVG markup. Express now filters structured style and URL attributes on persistence and reload. Signature HTML is sanitized on write and read. |
| Unlayer loading, editing and export | Live SDK authoring, image metadata edits, merge-field insertion, saving and design reload passed in Chromium. The app reads exported image markup in an inert fragment. Chromium observed no app-frame requests for the external fixture image during inspection. Cross-service tests confirmed that Express strips active markup from both editable design text and exported HTML. The SDK executes in a dedicated-origin frame, with origin and source checks on the message bridge. |
| Campaign snapshots and legacy storage | Chromium exercised the campaign snapshot preview with the same isolation as template previews. A disposable Express fixture seeded directly into legacy SQL storage returned sanitized HTML. Campaign snapshot responses sanitize stored content on read. |
| Personalization | Express fixtures preserved placeholder and fallback behavior, escaped inserted text, encoded URL segments, rejected header control characters and stripped unsafe URL substitutions. HTML is sanitized again after substitution. |
| Source view and download | Chromium showed literal HTML in a read-only textarea and downloaded the rendered attachment without navigating the app. The response carries a sandbox policy and no referrer. An attachment opened from disk uses the sanitized HTML and the local viewer's policy. |

Server probes cover scripts, event handlers, unsafe schemes, SVG, nested documents, forms, meta refresh and external CSS. Chromium separately exercises containment against unsanitized fixtures at the render boundary. The production Unlayer origin and browser headers still require verification against the actual deployment. The isolated provider editor can use external authoring resources under the provider's policy. The BulkMailer render preview applies its own image policy.

## Managed images

- Separate PostgreSQL 17 connections tested two successful same-account uploads, one success from two uploads competing for the final allowance, a further quota rejection and a simultaneous upload for a different account. Duplicate image payloads produced separate immutable keys and were charged separately.
- A synthetic S3 adapter accepted the bytes and returned an error. A separate probe failed the ready-state metadata write after storage accepted the object. Both reservations stayed accounted for and retryable. A pending reservation without an object modeled process interruption. Controlled timestamps made these three cases eligible for retry. Repeated cleanup claims and finish calls cleared them and restored the exact byte total.
- Disposable SQL covered template deletion with a retained campaign, signature deletion with a retained template, copying a published managed image across accounts and replacing the source image while a campaign kept its original content. Restricted access denied cross-owner image claims. The real PostgreSQL race probe confirmed that a reference write holding the asset lock prevented cleanup from claiming it, and that a committed cleanup claim prevented a new reference. Final reference removal reset the grace period.
- AWS provisioning and write/delete permissions reuse the accepted development evidence at `1c03a47`. The disposable tests used no live AWS storage. The development hosted PostgreSQL application and Gmail writer connections passed restricted privilege checks over the verified CA. Both lacked direct Gmail credential reads and image cleanup execution. The application role retained image metadata read access. No forward migration was needed.

## Mobile Settings drawer

The current owner shell removed the shared trigger from the header. Settings now provides a mobile trigger beside the page heading. Chromium passed keyboard opening, Escape, focus restoration, selecting Settings, responsive visibility and the existing native POST assertion. The test also passed against a clean copy of the hardening checkpoint. Current-workspace screenshots at 1440 px and 390 px are in `frontend/.test-work/phase-5/` as `senders-desktop.png`, `senders-mobile.png` and `senders-mobile-drawer.png`. Inspection against all seven owner references confirmed the trigger sits in the header and the drawer keeps the compact navigation hierarchy. Sender metadata wraps at 390 px. Settings layout redesign remains deferred.

## Regression and release

| Check | Result |
| --- | --- |
| Backend, frontend unit, and disposable database integration | PASS. 25, 17 and 7 tests. |
| Cross-service contracts and real PostgreSQL quota | PASS. 10 tests, including the opt-in PostgreSQL case. The expanded persistence contract passed again after adding the image and rendering probes. |
| Chromium | PASS. 28 registered public/workspace tests, including live Unlayer reload. Focused reruns verified the later editor, campaign, preview and download assertions. |
| Compilation security | PASS. 14 tests across Turbopack and Webpack. |
| Both production builds, lint and type checks | PASS. Chromium uses the isolated frontend production build. The working-tree frontend lint retains one warning in the owner capture config. |
| Dependency audits | PASS. Both npm packages reported zero vulnerabilities. |
| Secret scanning, workflows and Git whitespace | PASS. Redacted Gitleaks history scan, actionlint and Git diff checks. |
| Working-tree formatting | FAIL in eight preserved owner shell and capture files. The checkpoint copy passed formatting. |

The working tree preserves changes to `frontend/src/components/global/sidebar.jsx`, `frontend/src/components/nav-main.jsx`, `frontend/src/components/nav-user.jsx`, `frontend/src/components/ui/app-sidebar.jsx` and `frontend/src/components/ui/sidebar.jsx`. Untracked owner files are `frontend/capture.config.mjs`, `frontend/src/components/global/workspace.css`, `frontend/src/components/global/workspace.tsx`, `frontend/test-results/` and `frontend/tests/e2e/capture.spec.mjs`.

AWS S3 is the standard provider for application object storage. Before release, schedule and monitor image cleanup, configure AWS cost monitoring, validate the production editor origin and host-only authentication cookies, review the Unlayer plan and provider dependencies, and verify production browser policies. Existing provider and infrastructure release gates still apply. Phase 6 development acceptance closes without starting Phase 7.
