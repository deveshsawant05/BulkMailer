# UI and user experience

Use [WCAG 2.2 AA](https://www.w3.org/TR/WCAG22/) as the accessibility target and [Nielsen's usability heuristics](https://www.nngroup.com/articles/ten-usability-heuristics/) as a design review guide. Passing a browser smoke test demonstrates a limited interaction, not compliance.

- Use semantic page structure, meaningful control names, persistent form labels, readable contrast, and predictable keyboard order. Keep focus visible and manage focus when dialogs open or close.
- Verify responsive layouts on desktop and mobile. Keep navigation and common controls consistent. Reveal advanced options when they are useful.
- Show loading, empty, success, and error states. Explain how to recover from errors and preserve drafts during recoverable failures. Make cancellation predictable and confirm irreversible operations.
- Show Gmail authorization and campaign status accurately. Explain quotas and pricing before a user commits to a paid or limited action.

## BulkMailer theme

The Montserrat landing page at `9956efb` defines the visual identity. The [root layout](../frontend/src/app/layout.js) loads the bundled Montserrat font once. The [global stylesheet](../frontend/src/app/globals.css) maps it to Tailwind's `font-sans` and supplies the shared brand and semantic variables. The landing styles use those variables and keep their existing layout, motion and wordmark treatment. The font applies to application controls and text. Email content, template previews and the editor's font choices have their own typography.

Login and registration use equal desktop columns, with a flat BulkMailer brand panel and a plain form surface. On tablet and mobile the brand panel becomes a compact band above the form. Verification uses the same branded layout, with a focused card for the inbox, resend and expired-link states. Forgot password uses the same left brand panel, including its sent state. Recovery confirmation, reset, errors and security actions use a focused, centered card with an icon, subtle border and shared landing-derived shadow. [Auth stylesheet](../frontend/src/app/auth/auth-design.css)

Auth controls use 38 px inputs and 44 px primary and Google buttons, the shared control radius, visible keyboard focus, and semantic error and status states. Auth panels, headline sizes and spacing use more compact dimensions while maintaining full-viewport layouts and readable inputs. Use the existing global font, brand, surface, focus and status tokens for future UI. Use the existing workspace primitives on application screens.

| Area | Convention |
| --- | --- |
| Brand and surfaces | Use the landing page's blue, ink, cool neutral line and pale surface tint. Use the existing semantic background, card, foreground, muted, border and destructive tokens for workspace surfaces and states. |
| Type hierarchy | Use Montserrat for interface text and controls. Use semibold or bold headings, regular body text and the muted semantic color for supporting copy. Keep labels visible. |
| Controls and focus | Reuse the current Button and input primitives in the workspace. In auth, use the ink primary action, blue hover and a visible blue focus outline. Maintain clear secondary and disabled states and expose progress or feedback in text. |
| Shape and spacing | Use the existing control radius, the landing preview's panel radius and its cool shadow for raised brand surfaces. Follow existing Tailwind spacing and use paired fields only when the viewport can accommodate them. Preserve keyboard and touch target sizes. |
| Light and dark | The landing page keeps its approved light presentation. Auth and protected interfaces consume the existing `.dark` semantic tokens where applicable. Keep error and success text readable against their status surfaces. |

Global typography, palette and branding changes require owner approval. Keep feature-specific changes scoped to the approved interface.

Authentication uses a focused panel with email/password login, a Google button, and explicit registration verification and recovery steps. Fields give keyboard focus, visible labels, accessible errors, and autocomplete hints. Password values clear on submission. Signup and recovery emails open a confirmation screen. Signup offers a way to resend the verification link. The confirmation screen handles all-device logout separately from current-device logout.

Automated browser checks cover keyboard focus, field labels, password visibility, responsive dimensions and both authentication choices. The isolated lifecycle suite captures account screens under `frontend/.test-work/phase-3-screenshots/`. Full contrast, assistive technology verification remain pending.

Owner approved the authentication UI before final verification. The only subsequent UI correction adds the shared left brand panel to Forgot Password, as explicitly requested. Final desktop and mobile evidence: `frontend/.test-work/phase-3-finalization/forgot-desktop.png` and `forgot-mobile.png`. No authentication behavior changed for this correction.
