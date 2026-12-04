---
name: incident-response
description: First-response playbook for a production incident: assess, communicate, mitigate, record. Use when something is broken or degraded in production.
---

# Incident response

1. **Assess severity.** Who is affected, how many, which functions. Use the team's severity levels; if unsure, choose the higher one.
2. **Assign roles.** One incident lead who coordinates and one person who communicates. Others investigate.
3. **Communicate early.** Post what is known, the impact and the time of the next update. Update on that schedule even if nothing has changed.
4. **Mitigate first, fix later.** Roll back, fail over, disable a feature flag, scale up or shed load. Restoring service comes before finding the root cause.
5. **Keep a timeline** with timestamps: detection, actions taken, results.
6. **Confirm recovery** with metrics, not assumptions. Keep watching for a while.
7. **Close out:** final message with impact and duration, then schedule a blameless review.

Avoid making several changes at once during an incident; you will not know which one helped.
