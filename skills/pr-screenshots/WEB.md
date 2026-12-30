# Web shots

Each page is loaded **once** and saved as a raw capture. Crops, boxes and labels are drawn from that capture, so framing fixes take seconds and need no browser.

```bash
cd <repo>
node <skill>/scripts/headless.cjs shoot    <dir> [out...]   # load pages, capture, annotate
node <skill>/scripts/headless.cjs annotate <dir> [out...]   # redo crop, boxes, labels only
node <skill>/scripts/headless.cjs retake   <dir> <out...>   # shoot again from jobs/<pr>.json
```

Name `out...` to run only those items. Runs are isolated, so several PRs can shoot at the same time. `.env.local` (repo or main checkout) is loaded for you: use `process.env.X`, never print it.

Do not use browser MCP tools, write your own Playwright scripts, or read the script sources.

## 1. Plan

- **Seen this page before?** `grep -l '<url path>' <skill>/jobs/*.json` and copy that item.
- **Servers:** use the URLs from the args. None given → start one from the PR checkout. A given server is down → reply "server down: <url>" and stop.
- **"Before"** comes from the real old code: a server on `main`, or an `origin/main` worktree. Never fake it by editing the new code's responses. For a new worktree, clone `node_modules` with `cp -cR` (Turbopack rejects a symlink).
- **Data:** find a record with one API query. None fits → mock the API response in `setup`, after you read the component's render condition.

## 2. shots.json

```json
{
  "logins": {
    "admin": "await page.goto('http://localhost:4102/signin'); await page.locator('input:visible').first().fill(process.env.STAGING_ADMIN_EMAIL); await page.locator('input[type=password]').fill(process.env.STAGING_ADMIN_PASSWORD); await page.keyboard.press('Enter'); await page.waitForURL((u) => !u.pathname.includes('signin'));"
  },
  "items": [
    {
      "out": "1295-01-fee-after.png",
      "login": "admin",
      "url": "http://localhost:4102/purchases/110907",
      "waitFor": "Handling Fee",
      "area": { "texts": ["Deposit", "Handling Fee"] },
      "highlights": [{ "text": "$50.00", "label": "$ only", "labelAt": "below" }]
    }
  ]
}
```

| Page fields (change → `shoot`) | |
|---|---|
| `login` | A name in `logins`. Signs in once per run, and its items share the session. Cookies ignore the port, so before and after servers on `localhost` can share one login. Without it: a copy of the user's browser profile. |
| `url`, `waitFor` | The page, and a text that shows it is ready. |
| `setup` | JS before the load: `page.route` mocks, `addInitScript`. |
| `before` | JS after the load: open a menu, click a tab. For hover: `dispatchEvent('mouseover')`. |
| `css` | Extra CSS, e.g. to hide a badge. |
| `viewport` | Default 1440x900. Phone: `{ "width": 390, "height": 844 }`. Grows by itself for a tall area. |
| `reload`, `settleMs` | Force a fresh load. Extra wait, default 500. |

| Framing fields (change → `annotate`) | |
|---|---|
| `area.texts` | Crop around these texts and the labels. Give one at each edge you want. |
| `area.selector` | Crop around an element. Can be combined with `texts`. A new selector needs `shoot`. No `area` → the whole viewport. |
| `pad`, `padTop`, `padBottom` | Space around the crop. Default `pad` 16. |
| `highlights[]` | `text` gets a red box. Optional: `label`, `labelAt` (`right`, `above`, `below`), `nth` (1-based, for repeated text). |

`"=Text"` matches a whole text exactly: `"=Bookings"` skips "View All Bookings".

Top-level `cookies` copies a login cookie to a local app: `[{ "from": "https://dev.example.com", "name": "token", "to": "localhost" }]`.

## 3. Read the result

| Result | Do |
|---|---|
| `ok 900x231 (4s)` | Nothing. |
| `error: text not found: "X" (near: "a", "b")` | Use a `near` text, then `annotate`. |
| `warn: content cut at the ...`, `error: ... Shoot again` | Fix the item, then `shoot <dir> <out>`. |
| `error: ... Timeout` | A `waitFor`, `login` or `before` step did not happen. Check its condition in the code. |

Done for you: before/after padded to the same size, spinners and lazy images awaited, animations finished, the Next dev overlay hidden, labels scaled for wide crops, good items saved to `jobs/<pr>.json`.

## Traps

- After a sort or filter click, wait for the new result, not for a text that was already there.
- MUI Dialog: use `.MuiDialog-paper` as `area.selector`.
- `<Trans>` and styled words split a text into elements: match one part, e.g. `"available"`.
- Geolocation: stub `navigator.geolocation.getCurrentPosition` with `page.addInitScript` in `setup`.
- Many PRs: one worktree and one server. Take every "before" on `origin/main`, then `git checkout --detach origin/<branch>`.
