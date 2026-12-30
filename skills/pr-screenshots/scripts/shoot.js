// Load one shots.json item, then save <dir>/raw/<out> (the whole viewport) and <out>.json (where every text is).
// draw.js crops and annotates from those two files, so framing changes need no browser.
const fs = require('fs');
const path = require('path');
const { findText, union } = require('./draw.js');

const run = (code, page) => new Function('page', `return (async () => { ${code} })()`)(page);

// Fields that change what is on the page. If one of these changes, a saved capture is out of date.
const captureKey = ({ url, waitFor, setup, before, css, viewport, login }) =>
  JSON.stringify([url, waitFor, setup, before, css, viewport, login]);

// A background tab pauses rAF, so app loaders never finish. Fake it, and say the tab is visible.
const preparePage = (page) => page.addInitScript(() => {
  window.requestAnimationFrame = (cb) => setTimeout(() => cb(performance.now()), 16);
  window.cancelAnimationFrame = (id) => clearTimeout(id);
  Object.defineProperty(document, 'visibilityState', { get: () => 'visible' });
  Object.defineProperty(document, 'hidden', { get: () => false });
});

const settle = async (page, ms) => {
  await page.evaluate(() => document.querySelectorAll('img[loading=lazy]').forEach((i) => { i.loading = 'eager'; }));
  await page.waitForFunction(() => {
    const onScreen = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.bottom > 0 && r.top < innerHeight; };
    const busy = [...document.querySelectorAll('[role=progressbar],.MuiCircularProgress-root,.MuiSkeleton-root')].some(onScreen);
    return !busy && [...document.images].filter(onScreen).every((i) => i.complete);
  }, null, { timeout: 30000 }).catch(() => {});
  await page.waitForTimeout(ms);
};

// Every rendered text: { text, box: parent element, chars: one [left, top, right, bottom] per character }.
// Adjacent text nodes (JSX like `{slot} banner`) count as one text.
const readTexts = (page) => page.evaluate(() => {
  const rect = (r) => [r.left, r.top, r.right, r.bottom].map((n) => Math.round(n * 10) / 10);
  const texts = [];
  window.__shotEls = []; // same order as texts, so measure() can scroll to one
  const range = document.createRange();
  const add = (el, nodes) => {
    const text = nodes.map((n) => n.data).join('');
    const box = el.getBoundingClientRect();
    if (!text.trim() || !box.width) return;
    const onScreen = box.bottom > 0 && box.top < innerHeight;
    const chars = !onScreen ? [] : nodes.flatMap((n) => Array.from({ length: n.length }, (_, i) => {
      range.setStart(n, i);
      range.setEnd(n, i + 1);
      const r = range.getBoundingClientRect();
      return r.width ? rect(r) : null;
    }));
    texts.push({ text: text.replace(/\u00a0/g, ' '), box: rect(box), chars });
    window.__shotEls.push(el);
  };
  const walk = (el) => {
    if (el.matches('script,style,noscript')) return;
    let nodes = [];
    for (const n of el.childNodes) {
      if (n.nodeType === Node.TEXT_NODE) nodes.push(n);
      if (n.nodeType !== Node.ELEMENT_NODE) continue;
      if (nodes.length) add(el, nodes);
      nodes = [];
      walk(n);
    }
    if (nodes.length) add(el, nodes);
  };
  walk(document.body);
  return texts;
});

const measure = async (page, { area }) => {
  const el = area?.selector && page.locator(area.selector).first();
  if (el) await el.waitFor({ state: 'visible', timeout: 5000 }).catch(() => { throw new Error(`area.selector not visible: ${area.selector}`); });
  let texts = await readTexts(page);
  const first = area?.texts?.[0] && texts.indexOf(findText(texts, area.texts[0]));
  if (first >= 0 || el) {
    if (first >= 0) await page.evaluate((i) => window.__shotEls[i].scrollIntoView({ block: 'center' }), first);
    else await el.evaluate((e) => e.scrollIntoView({ block: 'center' }));
    await page.waitForTimeout(300);
  }
  await page.evaluate(() => document.getAnimations().forEach((a) => { try { a.finish(); } catch {} }));
  texts = await readTexts(page);
  const selectors = {};
  if (el) {
    const b = await el.boundingBox();
    selectors[area.selector] = [b.x, b.y, b.x + b.width, b.y + b.height];
  }
  const boxes = [...Object.values(selectors), ...(area?.texts ?? []).map((t) => findText(texts, t)?.box).filter(Boolean)];
  return { texts, selectors, box: boxes.length ? union(boxes) : null };
};

const capture = async (page, dir, item) => {
  const size = item.viewport ?? { width: 1440, height: 900 };
  await page.unrouteAll({ behavior: 'ignoreErrors' });
  await page.context().unrouteAll({ behavior: 'ignoreErrors' });
  if (item.setup) await run(item.setup, page);
  const resized = JSON.stringify(page.viewportSize()) !== JSON.stringify(size);
  if (resized) await page.setViewportSize(size);
  if (page.url() !== item.url || item.reload || item.setup || resized) {
    await page.goto(item.url, { waitUntil: 'domcontentloaded', timeout: 120000 });
  }
  if (item.waitFor) await page.getByText(item.waitFor).first().waitFor({ state: 'visible', timeout: 60000 });
  const style = () => page.addStyleTag({ content: `nextjs-portal{display:none!important}html,body{scroll-behavior:auto!important}${item.css ?? ''}` });
  await settle(page, item.settleMs ?? 500);
  await style();
  if (item.before) {
    await run(item.before, page);
    await style(); // `before` may have opened another page
  }

  let m = await measure(page, item);
  if (m.box && (m.box[1] < -4 || m.box[3] > size.height + 4)) {
    // Too tall: grow the viewport in place, so the page keeps its state.
    const pad = (item.pad ?? 16) * 2 + (item.padTop ?? 0) + (item.padBottom ?? 0);
    await page.setViewportSize({ width: size.width, height: Math.ceil(Math.max(size.height, m.box[3] - m.box[1]) + pad + 200) });
    await settle(page, 300);
    m = await measure(page, item);
  }
  const raw = path.join(dir, 'raw', item.out);
  fs.mkdirSync(path.dirname(raw), { recursive: true });
  await page.screenshot({ path: raw });
  const { width, height } = page.viewportSize();
  fs.writeFileSync(`${raw}.json`, JSON.stringify({ key: captureKey(item), width, height, texts: m.texts, selectors: m.selectors }));
};

module.exports = { capture, captureKey, preparePage, run };
