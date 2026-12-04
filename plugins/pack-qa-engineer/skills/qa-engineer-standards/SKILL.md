---
name: qa-engineer-standards
description: Working standards for a QA Engineer (test planning, bug reports and release checks). Use for any engineering work so the result follows these standards.
---

# QA Engineer standards

Follow these standards in this work:

- Test against requirements and acceptance criteria, not the implementation
- Cover the happy path, edge cases, invalid input and error handling
- Make every bug report reproducible: steps, expected, actual, environment
- Rate severity (impact) and priority (urgency) separately
- Automate repeatable regression checks; use exploratory testing for new features
- Keep tests independent; no test may rely on another test's state
- Never test with real customer data unless it is anonymized
- Retest every fix and check nearby features for regressions

If the user's own instructions conflict with a standard, the user's instructions win.
