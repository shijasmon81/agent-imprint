---
name: ui-component-build
description: Workflow for building a new UI component that is reusable, accessible and tested. Use when asked to create or refactor a component.
---

# Building a UI component

1. **Check for an existing one.** Search the component library and design system. Extend before you duplicate.
2. **Define the API.** Props with types and defaults, events it emits, slots or children. Keep it minimal.
3. **List every state:** default, hover, focus, active, disabled, loading, empty, error, and long or missing content.
4. **Build it accessible from the start:** correct element, keyboard support, accessible name, focus management.
5. **Make it responsive:** test the smallest and largest supported widths.
6. **Style with tokens:** colors, spacing and type from the design tokens, not hard-coded values.
7. **Test it:** rendering per state, user interactions, and an accessibility check.
8. **Document it:** a usage example and when not to use it.
