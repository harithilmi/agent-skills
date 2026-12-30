# React Native shots

One call of `scripts/rn-shot.sh` = one shot. It handles reloads, LogBox, waits, scrolling, taps, one retry per step and the crop.

Needs a booted iOS Simulator or Android Emulator with a dev build of the app, `ffmpeg`, and `uv` (long shots only).

## Main chat: write the brief

The main chat never drives the simulator, not even for one quick retake: every tap re-sends its whole context. It calls `device_list` and `device_open` once, then invokes this skill with one line per row:

`<pr> | AD <agent-device path> | bundle <id> | main patch <file> | gql <endpoint> <-H headers> | row <n> <name>: <screen>, testID <id>, taps <id,id>, wait-text <api text>, state <what must show>, data <setup + restore>, dev <url,url>`

- Add the user's words and known traps. Fill in every testID and tap, so the fork never reads app source.
- **One row per invoke.** List all shots first (accounts × languages × before/after) and order them so each switch happens once. Ask the user for all manual account changes in one go.
- **Main patch:** commit testIDs on the branch on their own, then `git show <commit> > /tmp/pr-shots/<pr>/testids.patch`. Check it fits `main` without touching the working tree: `T=$(mktemp); GIT_INDEX_FILE=$T git read-tree main && GIT_INDEX_FILE=$T git apply --cached --check <patch>; rm -f $T`. It fails → try a 3-way apply in a throwaway worktree, then a `main`-only patch by hand.
- **`data`:** the exact GraphQL body, and the body that restores it.
- **`dev`:** URLs of an uncommitted dev hook (below), in shot order, plus `uncommitted dev hook: <files>`.
- Static PNGs by default, also for a flow: shoot its key states side by side. Say `video` only when motion is the point.

## Fork: shoot

```bash
AD=<path> <skill>/scripts/rn-shot.sh /tmp/pr-shots/<pr>/<pr>-<name>-after.png <testID> \
  [--reload] [--wait-text "<api text>"] [--tap <testID>]... [--hold <testID>] [--back] [--full]
```

It prints `OK <file> WxH` or `FAIL <step>: <reason>`. On `FAIL`, fix that one thing. Do not take over by hand.

- `--reload`: after every branch switch or `git apply`. `--wait-text`: always, with text from the API.
- **Whole screen:** `rn-shot.sh <out.png> - --long` (about 1 min). The page does not move → the pan started on a carousel, so set `PAN_Y`. Use `width="280"` in the PR.
- **Video:** `--record` and an `.mp4` out. Run it in the foreground with `timeout: 600000`. Check it with `$AD record contact-sheet <file>`.
- **Order:** every "after" on the branch first, then switch to `main` once, apply the main patch, and shoot every "before". `git apply -R` at the end.
- **Budget:** about 10 calls per row, 15 for a flow or video. Past that, or after 2 failed takes, return `NEEDS STATE: <what is missing>`.
- Never call `device_screenshot`: the image stays in context. Never write your own take script.

## State

| State | How |
|---|---|
| Reachable by scroll or tap | The fork does it. |
| Data or account | `scripts/rn-gql.sh <bundle> <endpoint> <body.json> [-H …]` (iOS Simulator only), then `$AD open <bundle> --relaunch --metro-port <port>` (a Metro reload keeps the old API result). Run the restore body after the last shot. |
| App-only (store, flag, language, unlinked screen) | A dev hook from the brief: `$AD open <bundle> <scheme>://dev/<verb>/<arg>`. None in the brief → `NEEDS STATE: dev hook <what it must set>`. |
| Password, OTP, mid-gesture | `NEEDS STATE: <branch>, open <exact steps>`. The user sets it, then the main chat invokes again with `state ready`, and the fork only crops. |

**Dev hook** (main chat, never committed):

```ts
// app/devtools/devLinks.ts. Call listenDevLinks() in the app's __DEV__ block.
export const listenDevLinks = () =>
  Linking.addEventListener('url', ({ url }) => {
    const [verb, arg] = url.split('dev/')[1]?.split('/') ?? [];
    if (verb === 'lang') i18n.changeLanguage(arg);
    if (verb === 'premium') useUserStore.getState().setPremium(arg === '1');
  });
```

- Unlinked screen: add a `__DEV__`-only path to the linking config. If that config has a `'*'` route, add `filter: (url) => !(__DEV__ && url.includes('dev/'))` for the other hooks.
- The scheme must be in Info.plist. Never fake backend data with a hook.
- Stage by path, never `git add -A`. Keep a reusable hook in `<skill>/patches/<repo>-<name>.patch` (gitignored) and its URLs in the project notes.
- Languages: switch with the hook, not the settings screen. An open dialog stays open. Restore the first language at the end.

## Simulator rules

- One simulator and one Metro. Android only for Android-specific PRs.
- **No rebuild for JS-only PRs:** `scripts/rn-native-changed.sh` prints `JS_ONLY` → start Metro from the PR checkout (`npx expo start --port 8090`, not the user's 8081), then `$AD open <bundle> --relaunch --metro-port 8090`. Only `NATIVE: …` needs a build.
- **Checkout:** a worktree works if its `node_modules` is a real APFS clone. Otherwise `git checkout` in the main repo. Leave the user's uncommitted changes alone. If checkout refuses, stash, and `git stash pop` right after the shots.
- **Reload** with `$AD metro reload`, never `curl …/reload` (it prints 10k characters).
- **Input** only through `$AD`, never `simctl` or `adb`. Maestro (`maestro test flow.yaml`, no `launchApp`) only when the device tools are missing.
- `$AD` commands: `press <sel> --settle` · `longpress <sel> 1500 --settle` · `back --in-app --settle` · `scroll down --until '<sel>'` · `scroll top` · `wait text "<t>" 20000`.
- Target by exact `id="…"` or `label="…"`. Neither exists → return `NEEDS TESTID <element>`, do not guess pixels.
- Bottom-sheet content can be missing from the accessibility tree: check it by `testID`.

## Check

- Different heights → pad the smaller one: `ffmpeg -vf pad=W:H:0:0:white`.
- One tile, and `Read` only that: `ffmpeg -i b.png -i a.png -filter_complex "[0]scale=500:-1[a];[1]scale=500:-1[b];[a][b]hstack" pair.png`.
- Red box on a finished PNG: `NODE_PATH=<repo>/node_modules node scripts/annotate-shot.js in.png out.png 'x,y,w,h,label'`.
- PR layout: one `### <n>. <screen>` per row. Then upload as in `SKILL.md`.
- Python images: `uv run -q --with pillow --with numpy python …`. `rm` with variables: `rm "${DIR:?}/${NAME:?}.png"`.
