# UI and user experience

This owner-approved standard governs future BulkMailer UI work. Authenticated screens use a compact, professional, data-oriented SaaS layout. Before implementing or modifying user-facing functionality, read this standard and inspect the relevant shared components. The [product requirements](PRODUCT_REQUIREMENTS.md) and phase approvals determine which functionality may be implemented.

## Brand and approved interfaces

- Preserve the existing BulkMailer colour palette and theme. Use shared brand, surface, border, focus and semantic tokens for controls and states. Global font, palette and branding changes require explicit owner approval.
- Use Montserrat for interface text and controls. Reserve Genty Sans for the BulkMailer logo. Email content, template previews and editor font choices follow the message design.
- Preserve the original landing page's light presentation, layout, typography, content, wordmark treatment and animations. It defines the visual identity, as recorded at `9956efb`. The [root layout](../frontend/src/app/layout.js) loads Montserrat and the [global stylesheet](../frontend/src/app/globals.css) supplies shared brand and semantic tokens.
- Preserve the approved authentication design. Login, signup and Forgot Password, including its sent state, use the shared brand panel and form layout. On narrow screens the brand panel becomes a compact band. Verification uses the branded layout with focused inbox, resend and expired-link states. Recovery confirmation, reset, errors and security actions use focused centered cards. Keep the existing brand treatment, shared radii, 38 px inputs, 44 px primary and Google buttons, ink primary action, blue hover and visible blue focus. [Auth stylesheet](../frontend/src/app/auth/auth-design.css)
- Preserve labelled fields, accessible errors, autocomplete hints, password clearing on submission, the existing verification and recovery steps and separate current-device and all-device logout. Keep sensitive forms safe before hydration and without JavaScript using native POST and server-side validation and authorization. [Phase 3 report](phases/phase-3-completion.md)
- When authenticated appearance preferences are implemented in an approved phase, support Light, Dark and System consistently with the existing semantic tokens and system preference. Apply the selected appearance across the authenticated shell, controls, overlays, charts and states. Keep contrast and focus legible in each appearance. Preserve the approved landing and auth treatments.

## Reference direction

The owner deferred the comprehensive authenticated redesign until major product functionality is implemented. During Phase 6, apply these references to compact, accessible template and editor interfaces and their campaign integration. The seven original images remain the primary references for the later redesign.

Use Corral and FlowAI as the primary references for compact navigation, shell layout, tables, toolbars and information density. Use the other references selectively for metrics, charts, email composition, attachments, editors and personalized previews. Apply BulkMailer's own colours, typography, logo and shared components. References guide layout, proportions, spacing, hierarchy and interactions within approved feature scope. Disregard their branding, sample data, breadcrumb paths, repeated page titles and unrelated functionality. See the [reference index](design/references/README.md) for the mapping.

## Authenticated shell and navigation

- Use a compact collapsible sidebar as primary navigation and a responsive mobile drawer. Keep the active section clear in both expanded and collapsed states. Give icon-only controls accessible names.
- Keep the top bar slim and limited to necessary global controls. Provide profile, notification and settings access where the approved requirements call for it.
- Put the page title, optional description and contextual primary action in the main content area. Keep page titles out of the top bar. Use restrained content padding and consistent search, filter, sort and action toolbars.
- Do not use breadcrumbs anywhere in BulkMailer, including hierarchical paths such as `Dashboard / Campaigns / Create Campaign`. Use a simple back control for contextual return from a detail or editor screen. Use a step indicator for multi-step workflows. Omit breadcrumbs even where a reference shows them.

## Desktop density and typography

Adapt these targets to the existing shared primitives, the content and accessibility needs. Use a 4 px spacing scale and larger interactive targets where touch or accessibility requires them.

| Layout or control | Recommended desktop target |
| --- | --- |
| Sidebar, expanded | 220–240 px |
| Sidebar, collapsed | 56–64 px |
| Top bar | 48–56 px |
| Main content padding | 20–24 px |
| Section spacing | 16–24 px |
| Component spacing | 8–12 px |
| Card padding | About 16 px |
| Standard buttons and inputs | 32–36 px high |
| Table rows | 36–44 px high |
| Standard icons | 16–18 px |
| Corner radius | About 6–10 px |

| Interface text | Recommended desktop size |
| --- | --- |
| Page heading | 22–24 px |
| Section heading | 16–18 px |
| Card heading | 14–16 px |
| Body and navigation | 13–14 px |
| Table text | About 13 px |
| Secondary information | 12 px |
| Metric values | 24–28 px |

Establish hierarchy with font weight, spacing and alignment. Use semibold or bold headings, regular body text and readable muted copy. Keep data and primary actions in view. Avoid decorative sections, oversized cards and unnecessary whitespace.

## Shared components and states

Prefer flat or subtly layered surfaces, thin borders, moderate radii and minimal shadows. Use existing brand colours for primary actions and consistent semantic treatments for success, warning, error and informational states. Keep icon size and style consistent. Avoid excessive gradients, glass effects, decorative illustrations and unnecessary animation.

Reuse or incrementally extend the existing [workspace shell](../frontend/src/components/global/sidebar.jsx) and [UI primitives](../frontend/src/components/ui/). Extend shared patterns for page headers, buttons and icon buttons, inputs, selects and dropdowns, search and filter toolbars, tables and editable spreadsheets, pagination, tabs, statuses, metric cards and charts, dialogs, drawers and popovers, file uploads and attachment cards, recipient and personalization chips, notifications and confirmations. Keep hover, focus, selected, disabled, loading, empty, success and error states consistent. Feature work should stay local to the approved interface and avoid one-off visual variants, unrelated component libraries and changes to unrelated pages or global styles.

## Screen patterns

Apply each pattern when its functionality is approved.

| Screen | Pattern |
| --- | --- |
| Dashboard | Compact metric cards, sending capacity, meaningful charts and a recent campaign table. |
| Campaigns | Table-first layout with search, filters, sorting, statuses and contextual row actions. |
| Recipients | Spreadsheet-oriented layout with inline editing, column headers, row selection, validation indicators and contextual bulk actions. |
| Templates | Compact cards with previews, categories, favourites, search and consistent actions. |
| Editors | Content-first workspace with compact formatting tools and contextual configuration. Use the supported capabilities of Tiptap and Unlayer. |
| Campaign creation | Compact multi-step workflow with clear progress, autosave feedback and consistent navigation actions. |
| Attachments | Compact file rows or cards showing filename, size, type, mapping and validation status. |
| Personalized email previews | Present sender, recipient, CC/BCC, subject, body and attachments in a clear order, with responsive preview controls. |
| Analytics | Compact metric cards, readable charts, aligned filters and detailed tables. |
| Settings | Consistent navigation sections, concise forms and clear save actions. |
| Administration | Compact operational dashboard and tables using the shared design system. |

## Interaction and verification

- Target [WCAG 2.2 AA](https://www.w3.org/TR/WCAG22/) and use [Nielsen's usability heuristics](https://www.nngroup.com/articles/ten-usability-heuristics/) during review. Use semantic structure, persistent labels, accessible names, visible focus, predictable keyboard order and sufficient contrast. Manage focus when dialogs or drawers open and close. Keep critical controls usable at narrow widths and with touch.
- Show clear inline validation and meaningful feedback. Provide genuine empty states. Explain how to recover from errors, preserve drafts during recoverable failures, make cancellation predictable and confirm irreversible operations.
- Show Gmail authorization and campaign status accurately. Explain quotas and pricing before the user commits to a paid or limited action.
- Verify affected UI at desktop and mobile sizes and report deviations with screenshots or equivalent evidence. Review the affected interaction states and keyboard behaviour. Browser smoke coverage alone cannot establish accessibility conformance. Follow the [testing guide](TESTING.md).
- For a read-only consistency review, compare the affected UI with this standard, the references, the shared theme and approved requirements. Review layout density, typography, spacing, navigation, controls, tables, cards, icons, borders, statuses, responsiveness, accessibility and loading, empty, error and validation states. Identify duplicated components and unrelated UI changes. Capture representative evidence where possible and classify findings as critical, important or minor for owner review. Corrective implementation requires its own approval.

## Baseline observations

The Phase 5 shell uses a 224 px expanded sidebar, 60 px collapsed sidebar and a 48 px top bar. The profile menu displays the verified signed-in identity and links only to available settings and sign-out actions. Contextual back controls replace the existing slash-separated campaign and template headers. Existing dark tokens remain available for the separately approved appearance preferences.

Phase 3 automated checks covered keyboard focus, labels, password visibility, responsive dimensions and both sign-in choices. Final Forgot Password evidence is under `frontend/.test-work/phase-3-finalization/` as `forgot-desktop.png` and `forgot-mobile.png`. Full contrast and assistive technology verification remain pending.
