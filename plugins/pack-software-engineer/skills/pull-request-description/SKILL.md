---
name: pull-request-description
description: Write a clear pull request description that makes review fast. Use when opening or updating a pull request.
---

# Pull request description

1. **Title:** what changes, in the imperative ("Add retry to payment webhook").
2. **Why:** the problem or ticket, in one or two sentences.
3. **What changed:** the main changes as a short list; call out anything surprising.
4. **How to test:** exact steps or commands, and what the reviewer should see.
5. **Risk:** what could break, migrations, feature flags, rollout or rollback notes.
6. **Screenshots** for UI changes (before and after).
7. **Not included:** related work left for later.

Keep the pull request small enough to review in one sitting. Split it if the description needs more than one "why".
