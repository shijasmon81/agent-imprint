---
name: bug-fix-workflow
description: Step-by-step workflow for fixing a bug: reproduce, find the root cause, fix, and prove it. Use when asked to fix a bug, error or failing test.
---

# Bug fix workflow

1. **Reproduce.** Get the exact error, input and environment. Write a failing test or a minimal reproduction before changing code.
2. **Find the root cause.** Read the stack trace from the top of your code, not the framework. Ask "why" until you reach the real cause, not the symptom.
3. **Fix the cause.** Make the smallest change that fixes the root cause. Avoid wrapping the symptom in a try/except.
4. **Prove it.** The reproduction now passes. Run the related test suite to check nothing else broke.
5. **Look for siblings.** Search for the same pattern elsewhere in the codebase.
6. **Report.** Cause, fix, how it was verified, and anything not verified.
