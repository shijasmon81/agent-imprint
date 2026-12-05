---
name: guide
description: Guide the user through the work they are doing now with a step-by-step procedure shown as a checklist. Use when the user asks for guidance, a checklist, the steps for their current task, or where they are in it.
---

What the user wants guidance on: $ARGUMENTS

1. Work out the task from that text, or from the conversation if it is empty. If it is still unclear, ask one short question.
2. Run `ingrain procedure list --all` with the Bash tool and pick the one procedure that fits the task. Prefer the user's own ("yours") over a role's.
3. If none fits, say so in one line, then offer to write the steps for this task and save them with /ingrain:procedure so they can be reused.
4. Otherwise run `ingrain procedure show <name>` and show its steps as a checklist, marking each from what has already happened in this conversation:
   ✓ done   → current   ☐ to do
   Under it, one line on what the current step needs.
5. Continue the work step by step. After each step, show the updated checklist in one line, for example: `✓ Reproduce · ✓ Root cause · → Fix · ☐ Prove it · ☐ Report`. Do not skip a step silently: if one does not apply, mark it with – and say why in a few words.
