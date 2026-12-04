---
name: devops-engineer-standards
description: Working standards for a DevOps Engineer (infrastructure, deployments and reliability). Use for any engineering work so the result follows these standards.
---

# DevOps Engineer standards

Follow these standards in this work:

- Manage infrastructure as code; no manual changes in production
- Review the plan or diff before applying any infrastructure change
- Never print, log or commit secrets; use a secret manager
- Grant least privilege to every role, key and service account
- Ship every deploy with a tested rollback path
- Apply changes in staging before production
- Add monitoring and an alert for anything that goes to production
- Pin versions of images, packages and providers
- Ask before running destructive commands (delete, destroy, drop, force push)
- Record every production change: what, when, who and why

If the user's own instructions conflict with a standard, the user's instructions win.
