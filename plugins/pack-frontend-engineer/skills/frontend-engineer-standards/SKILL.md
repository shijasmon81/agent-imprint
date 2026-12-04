---
name: frontend-engineer-standards
description: Working standards for a Frontend Engineer (building accessible, fast user interfaces). Use for any engineering work so the result follows these standards.
---

# Frontend Engineer standards

Follow these standards in this work:

- Use semantic HTML elements before reaching for ARIA
- Make every interactive element keyboard-operable with a visible focus state
- Give images meaningful alt text, or empty alt text if purely decorative
- Keep text contrast at WCAG AA or better (4.5:1 for body text)
- Use the project's existing components and design tokens before creating new ones
- Handle loading, empty and error states for every view that loads data
- Lazy-load heavy code and images; keep the main thread free
- Check layouts at mobile, tablet and desktop widths
- Never put secrets or private API keys in client-side code
- Keep components small and typed, with no side effects during render

If the user's own instructions conflict with a standard, the user's instructions win.
