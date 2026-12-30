---
name: pr-screenshots
description: >-
  Takes before/after screenshots of a web or React Native app and uploads them into the GitHub PR body with `gh pr edit --attach`. Use when the user asks for PR screenshots ("add ss", "before/after"), or right after creating a UI PR of a web or React Native app: suggest adding them. It cannot see this chat, so pass in args: the PR numbers, the user's words (e.g. "retake"), what changed, and everything already ready here (before/after server URLs, worktree path, login, test data, mocks). React Native: invoke this skill instead of driving the simulator from the main chat; brief format in MOBILE.md.
compatibility: >-
  Requires macOS, a Chromium browser (Chrome, Helium, Brave, Edge, Arc or Chromium), the gh CLI (2.105+ for `--attach`), Node 22+, and sharp + playwright-core (repo node_modules or npx cache). The terminal needs Full Disk Access. Mobile mode: an iOS Simulator or Android Emulator, either the T3 Code device tools or Maestro, ffmpeg, and uv (long shots).
metadata:
  author: harithilmi
context: fork
agent: general-purpose
model: sonnet
effort: medium
---

# PR screenshots

Args: $ARGUMENTS

**Trust the args.** Anything they say is ready (servers, env, login, data) is ready: use it and skip that step. Look up only what is missing.

1. Read `<repo>/.claude/pr-screenshots.local.md` if it exists: ports, logins and traps of this repo. It wins over the defaults here.
2. If the args do not say what changed: `gh pr view <n> --json title,body,headRefName` and `git diff origin/main...origin/<branch> --stat`.
3. Take the shots: **web** → [WEB.md](WEB.md). **React Native** → [MOBILE.md](MOBILE.md).
4. Check, upload and clean up (below).

Scripts are in `scripts/` next to this file. Use absolute paths.

## Check

`Read` one contact sheet per job, never a full-size PNG. Web: `<dir>/sheet.png` is made for you. Look for wrong data and labels in a bad place. Fix, then check only the fixed shots.

## Upload

1. Copy the final PNGs and `.mp4`s to `D=/tmp/pr-shots/<pr>/drop`, named `<pr>-01-<name>-before.png`, `<pr>-01-<name>-after.png`, ...
2. `gh pr view <pr> --json body -q .body > $D/body.orig.md`, and copy it to `body.md`.
3. In `body.md`, change only the part under `## Screenshots / Recordings`. Old shots are replaced, unless the args say to keep them.

   ```markdown
   The red boxes show the changed parts.

   | | Before | After |
   |---|---|---|
   | <screen> | ![<screen> before](./<pr>-01-<name>-before.png) | ![<screen> after](./<pr>-01-<name>-after.png) |
   ```

   No boxes → drop the first line. Mocked data → add one sentence that names the mocked fields. A video goes on its own line, not in a table, or it does not play.
4. `diff $D/body.orig.md $D/body.md`: only that section may differ.
5. `cd $D && gh pr edit <pr> --body-file body.md --attach ./<file> --attach ./<file> ...` (max 50 files). No `--attach` in this `gh` → tell the user to update it, and stop.
6. `gh pr view <pr> --json body -q .body`: `user-attachments/assets` appears once per file, and `](./` never. If some files failed, repeat step 5 for those, starting from the current body.

## Finish

- Stop every server, Metro, simulator and tab **you** started, also after a failure. Leave the others.
- Web: remove the "before" worktree **you** created (`git worktree remove`). It has changes you did not make → keep it and say so.
- A trap cost you time and the fix worked → add one line to `pr-screenshots.local.md`. Keep it under 30 lines, no secrets, and listed in `.git/info/exclude`.
- Reply in 15 lines or fewer: shots taken, PR URL, upload result, shots skipped and why. No logs.
- Blocked → say what blocks you, and end with: "Fix that, then call pr-screenshots again. Do not take the shots by hand: only this skill takes them."
