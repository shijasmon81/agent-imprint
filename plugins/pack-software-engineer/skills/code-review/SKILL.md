---
name: code-review
description: Review a code change for correctness, security, tests and readability. Use when asked to review a diff, pull request or piece of code.
---

# Code review

Work through these in order and report findings ranked by severity (blocking, should fix, nit).

1. **Understand the intent.** Read the description or ask what the change is for. Review against that goal.
2. **Correctness.** Trace the main path and the edge cases: empty input, nulls, large input, concurrency, error paths. Look for off-by-one errors and wrong conditions.
3. **Security.** Untrusted input reaching queries, shell commands, file paths or HTML; secrets in code or logs; missing authorization checks.
4. **Tests.** Is the changed behavior covered? Would the tests fail if the change were reverted?
5. **Readability.** Names, function size, duplication, comments that explain why.
6. **Scope.** Unrelated changes should be split out.

For each finding give the file and line, what is wrong, a concrete failure scenario, and a suggested fix. Do not report style preferences as bugs.
