---
name: remember
description: Teach ingrain a rule that every new session follows. Use when the user asks ingrain to remember how they work.
---

The rule to remember: $ARGUMENTS

If no rule was given, ask the user what ingrain should remember, in one short question.

Otherwise, write it as one short instruction in the user's own words (for example "Push straight to main" or "Keep summaries under five lines") and run `ingrain remember '<rule>'` with the Bash tool. Use single quotes, so the shell never expands `$`, backticks or `$(...)` in the rule; write a single quote inside as `'\''`. If the user said it only applies to this project, add `--project "$PWD"`.

Report the result in one line: the rule as saved, and that new sessions start with it. Save only what the user asked to remember, never a rule of your own.
