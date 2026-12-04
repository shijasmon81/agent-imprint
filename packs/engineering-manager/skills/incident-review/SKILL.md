---
name: incident-review
description: Run and write a blameless incident review (postmortem). Use after an outage, incident or significant failure.
---

# Blameless incident review

1. **Summary:** what happened, impact (who, how many, how long), current status.
2. **Timeline:** detection, response and resolution with timestamps.
3. **Root causes:** ask "why" until you reach system causes (missing checks, unclear ownership, gaps in tooling). People are never the root cause.
4. **What went well and what was hard.**
5. **Action items:** each one specific, with an owner, a due date and a priority. Prefer fixes that prevent the whole class of problem.

Use neutral language: "the deploy ran without a check", not "X forgot".
