// Self-check on a small local page: PR_SHOTS_REPO=<repo with sharp> node test.cjs
const assert = require('assert');
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { promisify } = require('util');
const execFile = promisify(require('child_process').execFile);

const hits = { login: 0, page: 0 };
const server = http.createServer((req, res) => {
  const user = req.headers.cookie?.match(/user=(\w+)/)?.[1];
  if (req.url.startsWith('/login')) {
    hits.login++;
    res.setHeader('set-cookie', `user=${req.url.split('=')[1]}; Path=/`);
    return res.end('signed in');
  }
  hits.page++;
  if (req.url === '/reloads' && !user) {
    res.setHeader('content-type', 'text/html');
    return res.end(`<p id="who">old</p><script>setTimeout(() => { document.cookie = 'user=back'; location.reload(); }, 300)</script>`);
  }
  res.setHeader('content-type', 'text/html; charset=utf-8');
  res.end(`<title>t</title><body style="margin:0;font:16px Arial"><p>Bookings for all</p><h1 style="margin:40px">Bookings</h1>
    <p id="who" style="margin:40px">Hello ${user ?? 'nobody'}, fee RM\u00a01.00 (16)</p>
    <div id="tall" style="margin:40px;height:1500px;background:#eef">Top of box<div style="margin-top:1450px">Bottom of box</div></div>`);
});

(async () => {
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const sharp = require(path.join(process.env.PR_SHOTS_REPO, 'node_modules/sharp'));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pr-shots-test-'));
  const item = (out, more) => ({ out, url: `${base}/`, area: { selector: '#who' }, ...more });
  const write = (d, items) => {
    fs.mkdirSync(d, { recursive: true });
    fs.writeFileSync(path.join(d, 'shots.json'), JSON.stringify({ items, logins: Object.fromEntries(['ann', 'bob'].map((u) => [u, `await page.goto('${base}/login?u=${u}')`])) }));
  };
  const cli = async (...args) => {
    const { stdout } = await execFile('node', [path.join(__dirname, 'headless.cjs'), ...args]).catch((e) => e);
    return stdout.startsWith('{') ? JSON.parse(stdout.slice(0, stdout.lastIndexOf('}') + 1)) : stdout;
  };
  const texts = (d, out) => JSON.parse(fs.readFileSync(path.join(d, 'raw', `${out}.json`), 'utf8')).texts.map((t) => t.text).join('|');
  const redPixels = async (file, minX = 0) => {
    const { data, info } = await sharp(file).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    let n = 0;
    for (let i = 0; i < data.length; i += info.channels) if ((i / info.channels) % info.width >= minX && data[i] === 229 && data[i + 1] === 57 && data[i + 2] === 53) n++;
    return n;
  };

  try {
    const items = [
      item('a.png', { login: 'ann', highlights: [{ text: 'RM 1.00', label: 'Fee' }] }),
      item('a2.png', { login: 'ann', reload: true }),
      item('b.png', { login: 'bob' }),
      item('typo.png', { login: 'ann', highlights: [{ text: 'Hello stranger' }] }),
      item('exact.png', { area: { texts: ['=Bookings'] } }),
      item('tall.png', { area: { selector: '#tall' } }),
      item('reloads.png', { url: `${base}/reloads` }),
      item('gone.png', { area: { selector: '#nope' } }),
    ];
    write(dir, items);
    // A second run at the same time must not mix with the first.
    const other = path.join(dir, 'other');
    write(other, [item('o.png', { login: 'bob' })]);
    const [r, o] = await Promise.all([cli('shoot', dir), cli('shoot', other)]);
    assert.deepEqual(Object.keys(o), ['o.png']);
    assert.match(o['o.png'], /^ok/);
    for (const out of ['a.png', 'a2.png', 'b.png', 'exact.png', 'tall.png', 'reloads.png']) assert.match(r[out], /^ok \d+x\d+ \(\d+s\)$/, `${out}: ${r[out]}`);
    assert.match(r['typo.png'], /^error: text not found: "Hello stranger" \(near: "Hello ann/);
    assert.match(r['gone.png'], /^error: area.selector not visible/);
    assert.equal(hits.login, 3, 'one login per account per run');
    assert.match(texts(dir, 'a2.png'), /Hello ann/);
    assert.match(texts(dir, 'b.png'), /Hello bob/);
    assert.match(texts(dir, 'reloads.png'), /Hello back/);
    assert.ok((await sharp(path.join(dir, 'tall.png')).metadata()).height >= 1500);
    assert.ok(await redPixels(path.join(dir, 'a.png')) > 200, 'box and label are drawn');
    assert.equal(await redPixels(path.join(dir, 'a.png'), 500), 0, 'the label sits next to the text, not at the edge of its block');
    assert.equal(await redPixels(path.join(dir, 'a2.png')), 0);

    const loads = hits.page;
    items[0].pad = 60;
    items[3].highlights = [{ text: 'Hello ann' }];
    items[4].before = 'await page.waitForTimeout(1)';
    write(dir, items);
    const again = await cli('annotate', dir, 'a.png', 'typo.png', 'exact.png');
    assert.match(again['a.png'], /^ok/);
    assert.match(again['typo.png'], /^ok/);
    assert.match(again['exact.png'], /^error: the page steps changed/);
    assert.equal(hits.page, loads, 'annotate loads no page');
    console.log('ok');
  } finally {
    server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
})().catch((e) => { console.error(e); process.exit(1); });
