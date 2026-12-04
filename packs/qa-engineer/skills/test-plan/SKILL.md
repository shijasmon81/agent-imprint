---
name: test-plan
description: Write a test plan for a feature or release. Use when planning testing for a new feature, a change or a release.
---

# Test plan

1. **Scope:** what is being tested, what is not, and why.
2. **Requirements:** list each acceptance criterion; every one needs at least one test.
3. **Test cases** per requirement:
   - happy path
   - boundaries (empty, minimum, maximum, just over the maximum)
   - invalid input and permissions
   - error and recovery (network failure, timeouts)
   - for UI: supported browsers and devices, accessibility
4. **Test data and environments** needed, and how to reset them.
5. **Automation:** which cases become automated regression tests.
6. **Risks:** areas most likely to break or hardest to test; test those first.
7. **Exit criteria:** for example, no open blocking or critical bugs, all acceptance tests passing.

Write each case as: ID, steps, expected result.
