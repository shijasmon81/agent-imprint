---
name: procedure
description: Save the user's own step-by-step procedure (for example how their project releases or how they write a weekly report) so every new session follows it. Use when the user asks to save, add or change a procedure, workflow or checklist of their own.
---

The procedure to save: $ARGUMENTS

1. Work out the steps from that text and the conversation. Ask at most one short question if a step is unclear.
2. Write them as a short numbered list. Each step starts with a bold verb phrase and says how to do it in one or two sentences, for example: `1. **Bump the version.** Update package.json and the changelog.`
3. Choose a name (lowercase-with-hyphens, like `release` or `weekly-report`) and a one-line description ending with "Use when ...".
4. Show the name, description and steps, and ask the user to confirm or correct them.
5. Once confirmed, save it with the Bash tool:

   ```
   ingrain procedure add <name> --description "<description>" <<'STEPS'
   <the numbered steps>
   STEPS
   ```

   Add `--project "$PWD"` if it only applies to this project.
6. Report in one line that it is saved and that new sessions will follow it when a task matches.

Only save what the user asked for.
