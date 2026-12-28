# UI and user experience

Use [WCAG 2.2 AA](https://www.w3.org/TR/WCAG22/) as the accessibility target and [Nielsen's usability heuristics](https://www.nngroup.com/articles/ten-usability-heuristics/) as a design review guide. Passing a browser smoke test demonstrates a limited interaction, not compliance.

- Use semantic page structure, meaningful control names, persistent form labels, readable contrast, and predictable keyboard order. Keep focus visible and manage focus when dialogs open or close.
- Verify responsive layouts on desktop and mobile. Keep navigation and common controls consistent. Reveal advanced options when they are useful.
- Show loading, empty, success, and error states. Explain how to recover from errors and preserve drafts during recoverable failures. Make cancellation predictable and confirm irreversible operations.
- Show Gmail authorization and campaign status accurately. Explain quotas and pricing before a user commits to a paid or limited action.

The current tests cover representative public routes, login and signup labels, keyboard focus, and landing-page width. Complete contrast, screen-reader, and authenticated workflow checks remain future verification.
