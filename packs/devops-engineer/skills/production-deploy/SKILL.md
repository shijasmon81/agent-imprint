---
name: production-deploy
description: Safe production deployment checklist with verification and rollback. Use before, during and after deploying to production.
---

# Production deploy

**Before**
1. The change is reviewed, merged and passed CI. It ran in staging.
2. Database migrations are backward compatible with the running version.
3. The rollback plan is written down: the exact command or previous version.
4. You know which dashboards and alerts to watch. Avoid deploying right before you are unavailable.
5. Announce the deploy in the team channel.

**During**
6. Deploy gradually (canary or a percentage of traffic) if the platform supports it.
7. Watch error rate, latency and saturation for at least 10 minutes.

**Decide**
8. Roll back immediately if errors or latency rise beyond the agreed threshold. Investigate after rolling back, not before.

**After**
9. Verify the key user flows work. Confirm in the channel with the version deployed.
10. Record the change: version, time, who, and anything unusual.
