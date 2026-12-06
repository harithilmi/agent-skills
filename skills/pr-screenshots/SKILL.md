---
name: pr-screenshots
description: >-
  Takes before/after screenshots of a web or React Native app and uploads them into the GitHub PR body with `gh pr edit --attach`. Use when the user asks for PR screenshots ("add ss", "before/after"), or right after creating a UI PR of a web or React Native app: suggest adding them. Pass the PR numbers and the user's words (e.g. "retake") in args, plus dev server ports, test data or mocks if known. React Native: invoke this skill instead of driving the simulator from the main chat; brief format in MOBILE.md.
compatibility: >-
  Requires macOS, a Chromium browser (Chrome, Helium, Brave, Edge, Arc or Chromium), the gh CLI (2.105+ for `--attach`), Node, and sharp + playwright-core (repo node_modules or npx cache). The terminal needs Full Disk Access. Mobile mode: an iOS Simulator or Android Emulator, either the T3 Code device tools or Maestro, ffmpeg, and uv (long shots).
metadata:
  author: harithilmi
context: fork
agent: general-purpose
model: sonnet
effort: medium
---

# PR screenshots

This file holds what both platforms share. Read the one file for your PR now, take the shots with it, then come back for step 3 (check) and step 4 (hand off):

- **Web app:** [WEB.md](WEB.md), steps 0–2.
- **React Native app (simulator or emulator):** [MOBILE.md](MOBILE.md).

**One at a time across threads.** Several agent threads running dev servers, Metro and sims at once took a 32 GB Mac to load average 500+. Before you start ANY dev server, Metro, sim, emulator or preview tab: `shot-lock acquire <repo>#<pr>` (it waits for its turn; let the wait run, don't work around it). When the shots are on the PR, or on any failure, stop everything you started, then `shot-lock release <repo>#<pr>`. Use 1 sim only, never the Android emulator unless the PR is Android-specific. Never stop a server you didn't start (the user's own `expo start` on 8081 stays).

## Options

Env vars: `PR_SHOTS_BROWSER` (`helium`, `chrome`, `brave`, `edge`, `arc`, `chromium`; default is the first one installed, Helium first), `PR_SHOTS_PROFILE` (default: the profile used last, e.g. `"Profile 1"`), `PR_SHOTS_REPO` (default: the git repo you run it from). `PR_SHOTS_COOKIES` (`<site>=<host>` pairs, comma-separated: copy the site's cookies to a local host, e.g. `https://dev.example.com=localhost` when the local app reuses the dev login; set it per repo in the project notes).

## Project notes

Each repo can have `<repo>/.claude/pr-screenshots.local.md`: what this skill learned about that repo (ports, login cookies, test data, traps). It is local to each person and never committed.

- **Start:** read it if it exists. Follow it over the defaults below.
- **Not ignored yet:** add `.claude/pr-screenshots.local.md` to `<repo>/.git/info/exclude` (local ignore, no commit).
- **After a fix that worked** (not a guess), append one line: the trap and the fix. Example: `- admin app: open http://admin.localhost:4333, needs the cookie below`.
- Keep it under 30 lines: merge or drop old lines. No tokens, passwords or other secrets.

## Input and output

This skill runs in a forked subagent, so it does not see the main chat. Everything it knows comes from the args below and from the repo, `gh` and the browser.

Args: $ARGUMENTS

- If the args do not say what a PR changed, read it: `gh pr view <n> --json title,body,headRefName` and `git diff origin/main...origin/<branch> --stat`.
- Run `headless.cjs` from inside the repo: `cd <repo> && node <skill>/scripts/headless.cjs ...`. It finds the repo with `git`.
- **PR already has shots:** retake them and replace the old ones in step 4, unless the args say to keep them.
- **Could not finish?** Say what blocks you and end with: "Fix that, then call pr-screenshots again. Do not take the shots by hand: only this skill takes them."
- **Reply to the main chat in 15 lines or fewer:** for each PR, the shots taken, the PR URL, the upload result from step 4, and any shot you skipped and why. No image content and no logs. The main chat pays for every line you send back.

The goal is a few small, clearly marked shots with little time and few tokens. Most cost in past runs came from guessing: test data, crop coordinates, render conditions, and big tool outputs. Each step below removes one guess.

Scripts are in `scripts/` next to this file (this skill's base directory, given when it loads; do not assume `~/.claude/skills`):

| Script             | What it does                                                                                                                                                                                                                                                                                              |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `shoot.js`         | Reads `shots.json`. For each item it opens the page, waits until it is ready, highlights the text, crops and saves.                                                                                                                                                                                       |
| `headless.cjs`     | Modes: `shoot <dir>`, `retake <dir> <out...>`, `fresh`. Starts a headless copy of your browser (copy of the last-used profile's cookies, `~/.pr-shots-browser`, CDP 127.0.0.1:9333) if it is not up, serves the folder on :8765, runs `shoot.js`, prints the result. |
| `sheet.js`         | Stacks the PNGs into one small image, so a single `Read` checks all shots.                                                                                                                                                                                                                                |
| `annotate-shot.js` | Draws boxes on an existing PNG (sharp). Fallback only. `shoot.js` highlights in the DOM, which is exact.                                                                                                                                                                                                  |

If a tool call comes back "interrupted", look at the files before you run it again. The job usually finished.

## 3. Check with one image, once

`headless.cjs shoot` writes `<dir>/sheet.png` by itself after each run. For a sheet across several folders, make **one** contact sheet of **all** shots of the job, from all PRs:

```bash
NODE_PATH=<repo>/node_modules node <skill>/scripts/sheet.js /tmp/pr-shots/sheet.png <all pngs>
```

`Read` only `sheet.png`, and only once per job. Do not read a sheet for each batch, and never read a full-size PNG: to check a detail, crop and resize with sharp first. The warnings in step 2 find most problems without images. The sheet finds what they cannot: wrong data on screen (for example a list that did not re-sort yet) or a label in a bad place. If a shot is bad, fix it, run it again, and check it with a sheet of only the fixed shots.

## 4. Upload into the PR body

`gh pr edit --attach` uploads each file and swaps its local path in the body for the uploaded URL. No browser is needed. Check it is there first: `gh pr edit --help | grep -q -- --attach`. If not, tell the user to update `gh` and stop here.

1. Copy only the final PNGs and `.mp4`s (no `sheet.png`, no raw files) to one folder: `D=/tmp/pr-shots/<pr>/drop`. Name them so the order is clear: `<pr>-01-<name>-before.png`, `<pr>-01-<name>-after.png`, `<pr>-02-...`.
2. Save the body: `gh pr view <pr> --json body -q .body > $D/body.orig.md`. Copy it to `$D/body.md`.
3. In `body.md`, replace only what is under `## Screenshots / Recordings` (the template comment, or the old shots on a retake). Use local refs, relative to `$D`:

   ```markdown
   The red boxes show the changed parts.

   | | Before | After |
   |---|---|---|
   | <screen> | ![<screen> before](./<pr>-01-<name>-before.png) | ![<screen> after](./<pr>-01-<name>-after.png) |
   ```

   Put a video on its own line (`![](./<pr>-03-<name>-after.mp4)`), not in a table cell, so it renders as a player. If you used a mock, add one sentence that names the fields you changed. Leave the red-box line out if nothing is highlighted.
4. Run `diff $D/body.orig.md $D/body.md`. Only the screenshots section may change.
5. Upload from `$D`: `cd $D && gh pr edit <pr> --body-file body.md --attach ./<file> --attach ./<file> ...` (one `--attach` per file, max 50).
6. Verify: `gh pr view <pr> --json body -q .body | grep -c 'user-attachments/assets'` equals the file count, and `grep -c '](./'` is 0.

A non-zero exit means some files failed. The PR still gets the ones that worked. Run step 5 again for only the failed files, with the current body (`gh pr view` again) as `body.md`.
