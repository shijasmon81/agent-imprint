---
name: accessibility-check
description: Check a page or component for accessibility problems against WCAG 2.2 AA. Use when building or reviewing UI, or when asked about accessibility.
---

# Accessibility check

Go through each item and report failures with the element, the problem and the fix.

1. **Keyboard:** Tab through everything. Order is logical, nothing is unreachable, no keyboard traps, focus is always visible. Esc closes dialogs and focus returns to the trigger.
2. **Semantics:** one `h1`, headings in order, landmarks (`header`, `nav`, `main`, `footer`), lists as lists, buttons for actions and links for navigation.
3. **Names:** every control has an accessible name (label, `aria-label` or visible text). Icon-only buttons are labeled.
4. **Forms:** every input has a `<label>`; errors are announced, say how to fix them, and are linked with `aria-describedby`.
5. **Images and media:** informative images have alt text; decorative ones have `alt=""`; videos have captions.
6. **Color:** contrast 4.5:1 for text, 3:1 for large text and UI parts; color is never the only way information is shown.
7. **Motion and zoom:** respects `prefers-reduced-motion`; the page works at 200% zoom and 320px width without horizontal scrolling.
8. **Dynamic content:** updates that matter are announced (`aria-live`); dialogs use proper dialog semantics.

Finish with a short list: blocking issues first, then improvements.
