// Take, crop and annotate PR screenshots, driven by <dir>/shots.json. Run it from inside the repo (or set PR_SHOTS_REPO).
//   node headless.cjs shoot    <dir> [out...]   load each page once, save the raw capture, then annotate
//   node headless.cjs annotate <dir> [out...]   crop and annotate the saved captures again, no browser
//   node headless.cjs retake   <dir> <out...>   shoot saved items again, from ../jobs/<pr>.json
// Every ok item is saved to ../jobs/<pr>.json (pr = leading digits of `out`).
// Each run starts its own headless browser on a free port, with a temporary copy of your profile's
// cookies and storage (mode 700, deleted at the end), so runs never mix.
const { execFileSync, execSync, spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { capture, captureKey, preparePage, run } = require('./shoot.js');
const { draw } = require('./draw.js');

const SUPPORT = path.join(os.homedir(), 'Library/Application Support');
// Chromium browsers on macOS: [app, binary, user data dir]. First installed one wins.
// Override with PR_SHOTS_BROWSER=<name>, e.g. PR_SHOTS_BROWSER=brave.
const BROWSERS = {
  helium: ['Helium', 'Helium', 'net.imput.helium'],
  chrome: ['Google Chrome', 'Google Chrome', 'Google/Chrome'],
  brave: ['Brave Browser', 'Brave Browser', 'BraveSoftware/Brave-Browser'],
  edge: ['Microsoft Edge', 'Microsoft Edge', 'Microsoft Edge'],
  arc: ['Arc', 'Arc', 'Arc/User Data'],
  chromium: ['Chromium', 'Chromium', 'Chromium'],
};
const pick = () => {
  const want = process.env.PR_SHOTS_BROWSER?.toLowerCase();
  const names = want ? [want] : Object.keys(BROWSERS);
  for (const name of names) {
    const [app, bin, data] = BROWSERS[name] ?? [];
    const exe = app && `/Applications/${app}.app/Contents/MacOS/${bin}`;
    if (exe && fs.existsSync(exe) && fs.existsSync(path.join(SUPPORT, data))) return { exe, src: path.join(SUPPORT, data) };
  }
  throw new Error(`no Chromium browser found${want ? ` for PR_SHOTS_BROWSER=${want}` : ''} (${Object.keys(BROWSERS).join(', ')})`);
};
const { exe: BROWSER, src: SRC } = pick();
// The profile you used last (where you are logged in). Override with PR_SHOTS_PROFILE="Profile 1".
const PROFILE = process.env.PR_SHOTS_PROFILE
  ?? (() => { try { return JSON.parse(fs.readFileSync(path.join(SRC, 'Local State'), 'utf8')).profile.last_used; } catch {} })()
  ?? 'Default';
const REPO = process.env.PR_SHOTS_REPO ?? execSync('git rev-parse --show-toplevel', { encoding: 'utf8' }).trim();
const JOBS = path.join(__dirname, '..', 'jobs');
const prOf = (out) => out.match(/^(\d+)-/)?.[1];
const readJob = (pr) => { try { return JSON.parse(fs.readFileSync(path.join(JOBS, `${pr}.json`), 'utf8')); } catch { return {}; } };

// playwright-core from the repo, or from the npx cache (any `npx playwright` run fills it).
const pwPath = () => {
  try { return require.resolve('playwright-core', { paths: [REPO] }); } catch {}
  const npx = path.join(os.homedir(), '.npm/_npx');
  for (const d of fs.existsSync(npx) ? fs.readdirSync(npx) : []) {
    const p = path.join(npx, d, 'node_modules/playwright-core');
    if (fs.existsSync(path.join(p, 'package.json'))) return p; // skip half-installed npx dirs
  }
  throw new Error('playwright-core not found: run `npx -y playwright-core --version` once');
};

const copyLogin = (data) => {
  try { fs.accessSync(path.join(SRC, 'Local State'), fs.constants.R_OK); }
  catch { throw new Error(`macOS blocks reading ${SRC}: give your terminal app Full Disk Access (System Settings > Privacy & Security), or set PR_SHOTS_BROWSER`); }
  fs.mkdirSync(path.join(data, PROFILE), { recursive: true, mode: 0o700 });
  fs.copyFileSync(path.join(SRC, 'Local State'), path.join(data, 'Local State'));
  for (const f of ['Cookies', 'Cookies-journal']) fs.copyFileSync(path.join(SRC, PROFILE, f), path.join(data, PROFILE, f));
  for (const d of ['Local Storage', 'Session Storage'])
    fs.cpSync(path.join(SRC, PROFILE, d), path.join(data, PROFILE, d), { recursive: true, force: true });
};

const withBrowser = async (work) => {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'pr-shots-'));
  let proc;
  const clean = () => {
    proc?.kill('SIGKILL');
    fs.rmSync(data, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  };
  for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.once(sig, () => { clean(); process.exit(1); });
  try {
    copyLogin(data);
    proc = spawn(BROWSER, [
      '--headless=new', `--user-data-dir=${data}`, `--profile-directory=${PROFILE}`,
      '--remote-debugging-port=0', '--remote-debugging-address=127.0.0.1',
      '--no-first-run', '--disable-extensions', '--window-size=1440,900', 'about:blank',
    ], { stdio: 'ignore' });
    const portFile = path.join(data, 'DevToolsActivePort');
    const port = () => { try { return fs.readFileSync(portFile, 'utf8').split('\n')[0]; } catch { return ''; } };
    for (let i = 0; i < 60 && !port(); i++) await new Promise((r) => setTimeout(r, 250));
    if (!port()) throw new Error('headless browser did not start');
    const { chromium } = require(pwPath());
    const browser = await chromium.connectOverCDP(`http://127.0.0.1:${port()}`);
    try { return await work(browser); } finally { await browser.close().catch(() => {}); }
  } finally {
    clean();
  }
};

// Test logins usually sit in .env.local. A worktree has none, so fall back to the main checkout's.
const loadEnv = () => {
  const main = path.dirname(path.resolve(REPO, execSync('git rev-parse --git-common-dir', { cwd: REPO, encoding: 'utf8' }).trim()));
  const file = [REPO, main].map((d) => path.join(d, '.env.local')).find((f) => fs.existsSync(f));
  if (file) process.loadEnvFile(file);
};

const copyCookies = async (ctx, cookies = []) => {
  for (const pair of (process.env.PR_SHOTS_COOKIES ?? '').split(',').filter(Boolean)) {
    const [site, host] = pair.split('=');
    await ctx.addCookies((await ctx.cookies(site)).map(({ name, value }) => ({ name, value, domain: host, path: '/' })));
  }
  for (const { from, name, to } of cookies) {
    const c = (await ctx.cookies(from)).find((c) => c.name === name);
    if (c) await ctx.addCookies([{ name, value: c.value, domain: to, path: '/' }]);
  }
};

const firstLine = (e) => String(e.message).split('\n')[0];

// Some apps reload themselves on a browser's first visit, which breaks whatever step was running.
const retryIfReloaded = (step) => step().catch((e) => {
  if (!/ERR_ABORTED|context was destroyed|interrupted by another navigation/.test(e.message)) throw e;
  return step();
});

// Returns { out: { error?, secs } }.
const captureAll = (dir, { items, logins = {}, cookies }) => withBrowser(async (browser) => {
  loadEnv();
  await copyCookies(browser.contexts()[0], cookies);
  // One page per login, signed in once. Items without `login` share your copied profile.
  const pages = new Map();
  const pageFor = (login) => {
    if (!pages.has(login)) pages.set(login, (async () => {
      if (login && !logins[login]) throw new Error(`no "${login}" in logins`);
      const ctx = login ? await browser.newContext() : browser.contexts()[0];
      const page = await ctx.newPage();
      await preparePage(page);
      if (login) await retryIfReloaded(() => run(logins[login], page)).catch((e) => { throw new Error(`login "${login}": ${firstLine(e)}`); });
      return page;
    })());
    return pages.get(login);
  };
  const done = {};
  for (const item of items) {
    const t = Date.now();
    let error;
    try {
      const page = await pageFor(item.login);
      let reload = item.reload;
      await retryIfReloaded(() => {
        const attempt = capture(page, dir, { ...item, reload });
        reload = true;
        return attempt;
      });
    } catch (e) { error = firstLine(e); }
    done[item.out] = { error, secs: Math.round((Date.now() - t) / 1000) };
  }
  return done;
});

const annotateAll = async (sharp, dir, items) => {
  const results = {};
  for (const item of items) {
    const raw = path.join(dir, 'raw', item.out);
    if (!fs.existsSync(`${raw}.json`)) { results[item.out] = 'error: no capture yet. Shoot it first'; continue; }
    const cap = JSON.parse(fs.readFileSync(`${raw}.json`, 'utf8'));
    results[item.out] = cap.key === captureKey(item)
      ? await draw(sharp, raw, cap, item, path.join(dir, item.out))
      : 'error: the page steps changed since the capture. Shoot again';
  }
  return results;
};

// Make before/after pairs the same size, so they line up in the PR table. Pads with the corner color.
const matchPairs = async (sharp, dir, outs) => {
  for (const before of outs.filter((o) => o.endsWith('-before.png'))) {
    const after = before.replace(/-before\.png$/, '-after.png');
    if (![before, after].every((f) => fs.existsSync(path.join(dir, f)))) continue;
    const files = [before, after].map((f) => path.join(dir, f));
    const meta = await Promise.all(files.map((f) => sharp(f).metadata()));
    const W = Math.max(...meta.map((m) => m.width)), H = Math.max(...meta.map((m) => m.height));
    for (const [i, f] of files.entries()) {
      if (meta[i].width === W && meta[i].height === H) continue;
      const { data } = await sharp(f).extract({ left: 0, top: 0, width: 1, height: 1 }).raw().toBuffer({ resolveWithObject: true });
      const buf = await sharp(f).extend({ right: W - meta[i].width, bottom: H - meta[i].height, background: { r: data[0], g: data[1], b: data[2] } }).toBuffer();
      fs.writeFileSync(f, buf);
    }
  }
};

const saveJobs = (items, logins, results) => {
  fs.mkdirSync(JOBS, { recursive: true });
  for (const it of items) {
    const pr = prOf(it.out);
    if (!pr || !results[it.out].startsWith('ok')) continue;
    const job = readJob(pr);
    job[it.out] = it;
    if (it.login) job.logins = { ...job.logins, [it.login]: logins[it.login] };
    fs.writeFileSync(path.join(JOBS, `${pr}.json`), JSON.stringify(job, null, 1));
  }
};

const readRetake = (dir, outs) => {
  const missing = outs.filter((o) => !readJob(prOf(o))[o]);
  if (missing.length || !outs.length) throw new Error(`not in jobs/: ${missing.join(', ') || '(no names given)'}`);
  const shots = {
    items: outs.map((o) => readJob(prOf(o))[o]),
    logins: Object.assign({}, ...outs.map((o) => readJob(prOf(o)).logins)),
  };
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'shots.json');
  const prev = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
  // Keep the folder's other items, so a later `annotate` still knows them.
  const kept = (prev.items ?? []).filter((i) => !outs.includes(i.out));
  fs.writeFileSync(file, JSON.stringify({ ...prev, logins: { ...prev.logins, ...shots.logins }, items: [...kept, ...shots.items] }, null, 1));
};

(async () => {
  const [mode, dirArg, ...outs] = process.argv.slice(2);
  if (!['shoot', 'annotate', 'retake'].includes(mode) || !dirArg) throw new Error('usage: headless.cjs shoot|annotate|retake <dir> [out...]');
  const dir = path.resolve(dirArg);
  if (mode === 'retake') readRetake(dir, outs);
  const shots = JSON.parse(fs.readFileSync(path.join(dir, 'shots.json'), 'utf8'));
  const unknown = outs.filter((o) => !shots.items.some((i) => i.out === o));
  if (unknown.length) throw new Error(`not in shots.json: ${unknown.join(', ')}`);
  const items = outs.length ? shots.items.filter((i) => outs.includes(i.out)) : shots.items;
  const sharp = require(path.join(REPO, 'node_modules/sharp'));

  const captured = mode === 'annotate' ? {} : await captureAll(dir, { ...shots, items });
  const results = await annotateAll(sharp, dir, items.filter((i) => !captured[i.out]?.error));
  for (const [out, { error, secs }] of Object.entries(captured)) results[out] = `${error ? `error: ${error}` : results[out]} (${secs}s)`;

  const ok = items.map((i) => i.out).filter((o) => results[o].startsWith('ok'));
  // A lone retake or annotate must still line up with the other half of its pair.
  await matchPairs(sharp, dir, [...new Set(ok.map((o) => o.replace(/-after\.png$/, '-before.png')))]);
  saveJobs(items, shots.logins, results);
  console.log(JSON.stringify(results, null, 1));
  if (ok.length) {
    const sheet = path.join(dir, 'sheet.png');
    execFileSync('node', [path.join(__dirname, 'sheet.js'), sheet, ...ok.map((o) => path.join(dir, o))],
      { env: { ...process.env, NODE_PATH: path.join(REPO, 'node_modules') }, stdio: 'ignore' });
    console.log(`sheet: ${sheet} (Read only this image)`);
  }
})().catch((e) => { console.log(`error: ${firstLine(e)}`); process.exit(1); });
