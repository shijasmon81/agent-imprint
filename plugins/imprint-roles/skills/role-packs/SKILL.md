---
name: role-packs
description: Working standards and step-by-step procedures for 19 jobs: accountant, business analyst, customer support agent, data scientist, devops engineer, engineering manager, financial analyst, frontend engineer, hr & recruiter, marketing manager, ml engineer, product manager, project manager, qa engineer, researcher, sales executive, software engineer, teacher, ux designer. Use when the user states their role or roles, asks to choose or change roles, or does work that belongs to one of these roles.
---

# Role packs

## Knowing the roles

The user can have one role or several (for example "ML engineer and teacher").

1. If the user's roles are clear from this conversation or from memory, use them.
2. If not, and the task clearly belongs to one role, assume it and say so in one short line.
3. If it is unclear, ask which role or roles fit, offering the closest few from the table below.
4. When the user picks, adds, removes or changes roles, confirm the active roles in one line. If memory is available, offer to remember them for future chats.
5. If the user's job is not in the table, say so plainly. Offer the closest role or roles, or to continue without a pack. Never invent a pack that does not exist.

## Using the roles

1. For each active role, read `roles/<role>/standards.md` and follow those standards for the rest of the conversation.
2. For each task, find the active role it belongs to. If one of that role's procedures matches, read that procedure file and follow its steps.
3. If two active roles disagree on a standard, follow the role the current task belongs to. If that is unclear, ask.
4. Read only the files of active roles. Do not load other roles.
5. The user's own instructions always win over any standard.

## Roles

| Role | Category | Folder | Procedures |
|---|---|---|---|
| Accountant | Finance | `roles/accountant/` | `bank-reconciliation.md`, `expense-review.md`, `month-end-close.md` |
| Business Analyst | Business | `roles/business-analyst/` | `process-mapping.md`, `requirements-gathering.md` |
| Customer Support Agent | Operations | `roles/customer-support/` | `escalation-handoff.md`, `support-reply.md` |
| Data Scientist | Data | `roles/data-scientist/` | `analysis-checklist.md`, `results-report.md` |
| DevOps Engineer | Engineering | `roles/devops-engineer/` | `incident-response.md`, `production-deploy.md` |
| Engineering Manager | Management | `roles/engineering-manager/` | `incident-review.md`, `one-on-one.md`, `weekly-status-update.md` |
| Financial Analyst | Finance | `roles/financial-analyst/` | `forecast-model.md`, `variance-analysis.md` |
| Frontend Engineer | Engineering | `roles/frontend-engineer/` | `accessibility-check.md`, `ui-component-build.md` |
| HR & Recruiter | People | `roles/hr-recruiter/` | `job-description.md`, `structured-interview.md` |
| Marketing Manager | Sales & Marketing | `roles/marketing-manager/` | `campaign-brief.md`, `campaign-performance-report.md` |
| ML Engineer | Data | `roles/ml-engineer/` | `model-card.md`, `model-release-checklist.md` |
| Product Manager | Product | `roles/product-manager/` | `feature-prioritization.md`, `product-requirements-doc.md` |
| Project Manager | Management | `roles/project-manager/` | `project-kickoff.md`, `risk-review.md` |
| QA Engineer | Engineering | `roles/qa-engineer/` | `bug-report.md`, `test-plan.md` |
| Researcher | Research | `roles/researcher/` | `literature-review.md`, `paper-structure.md` |
| Sales Executive | Sales & Marketing | `roles/sales-executive/` | `discovery-call-prep.md`, `follow-up-email.md` |
| Software Engineer | Engineering | `roles/software-engineer/` | `bug-fix-workflow.md`, `code-review.md`, `pull-request-description.md` |
| Teacher | Education | `roles/teacher/` | `lesson-plan.md`, `rubric.md` |
| UX Designer | Design | `roles/ux-designer/` | `design-handoff.md`, `usability-test-plan.md` |
