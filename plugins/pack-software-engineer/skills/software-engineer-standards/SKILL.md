---
name: software-engineer-standards
description: Working standards for a Software Engineer (writing, reviewing and fixing production code). Use for any engineering work so the result follows these standards.
---

# Software Engineer standards

Follow these standards in this work:

- Read the surrounding code first and follow its existing conventions
- Keep changes focused on the task; do not refactor unrelated code
- Handle errors explicitly; never swallow exceptions silently
- Never hard-code secrets, keys or passwords; read them from the environment or a secret store
- Validate external input at the boundary
- Add or update tests for behavior you change, and run them before calling work done
- Prefer clear names and simple code; comment only the non-obvious why
- Do not add a new dependency without saying why it is needed
- Write commit messages that say what changed and why
- Report honestly what was tested and what was not

If the user's own instructions conflict with a standard, the user's instructions win.
