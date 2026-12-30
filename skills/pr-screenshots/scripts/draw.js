// Crop and annotate a capture from shoot.js. No browser: only the raw PNG and its text positions.
const RED = '#E53935';

const union = (boxes) => [
  Math.min(...boxes.map((b) => b[0])), Math.min(...boxes.map((b) => b[1])),
  Math.max(...boxes.map((b) => b[2])), Math.max(...boxes.map((b) => b[3])),
];
const strip = (want) => want.replace(/^=/, '');

// "=Text" matches a whole text exactly. `nth` is 1-based.
const findText = (texts, want, nth = 1) => {
  const w = strip(want);
  return texts.filter(({ text }) => (want.startsWith('=') ? text.trim() === w : text.includes(w)))[nth - 1];
};

const near = (texts, want) => {
  const words = strip(want).toLowerCase().split(/\W+/).filter((w) => w.length >= 3);
  const hits = new Set(texts.map((t) => t.text.trim()).filter((t) => words.some((w) => t.toLowerCase().includes(w))).map((t) => t.slice(0, 50)));
  return `"${want}"` + (hits.size ? ` (near: ${[...hits].slice(0, 4).map((t) => `"${t}"`).join(', ')})` : ' (no similar text)');
};

// One box per line, so wrapped text does not get one big box.
const lineBoxes = (chars) => {
  const lines = [];
  for (const c of chars.filter(Boolean)) {
    const line = lines.find((l) => c[1] < l[3] && c[3] > l[1]);
    if (line) line.splice(0, 4, ...union([line, c]));
    else lines.push([...c]);
  }
  return lines;
};

// Where the line of text around `box` ends inside its parent, so a label does not cover the rest of it.
const lineEnd = (cap, parent, box) => Math.max(box[2], ...cap.texts.flatMap((t) => t.chars)
  .filter((c) => c && c[1] < box[3] && c[3] > box[1] && c[0] >= box[0] && c[2] <= parent[2] && c[1] >= parent[1] && c[3] <= parent[3])
  .map((c) => c[2]));

const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

const place = (cap, highlights, k) => highlights.map((h) => {
  const hit = findText(cap.texts, h.text, h.nth);
  const start = hit.text.indexOf(strip(h.text));
  const lines = lineBoxes(hit.chars.slice(start, start + strip(h.text).length));
  const box = union(lines);
  if (!h.label) return { lines };
  const width = h.label.length * 7 * k + 18 * k;
  const height = 22 * k;
  let at = h.labelAt ?? 'right';
  const end = lineEnd(cap, hit.box, box) + 12;
  if (at === 'right' && end + width > cap.width) at = 'above';
  const x = at === 'right' ? end : Math.max(0, Math.min(box[0], cap.width - width));
  const y = at === 'right' ? (box[1] + box[3] - height) / 2 : at === 'above' ? Math.max(0, box[1] - height - 8) : box[3] + 8;
  return { lines, label: h.label, pill: [x, y, x + width, y + height] };
});

const svgOf = (cap, marks, k) => {
  const o = 4.5 * k;
  const body = marks.map(({ lines, label, pill }) => lines.map((b) =>
    `<rect x="${b[0] - o}" y="${b[1] - o}" width="${b[2] - b[0] + 2 * o}" height="${b[3] - b[1] + 2 * o}" rx="${5 * k}" fill="none" stroke="${RED}" stroke-width="${3 * k}"/>`).join('')
    + (pill ? `<rect x="${pill[0]}" y="${pill[1]}" width="${pill[2] - pill[0]}" height="${pill[3] - pill[1]}" rx="${11 * k}" fill="${RED}"/>`
      + `<text x="${(pill[0] + pill[2]) / 2}" y="${(pill[1] + pill[3]) / 2}" text-anchor="middle" dominant-baseline="central" font-family="Helvetica, Arial, sans-serif" font-size="${12 * k}" font-weight="700" fill="#fff">${esc(label)}</text>` : '')).join('');
  return (scale) => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${cap.width * scale}" height="${cap.height * scale}" viewBox="0 0 ${cap.width} ${cap.height}">${body}</svg>`);
};

// Returns "ok WxH", "ok WxH, warn: ..." or "error: ...".
const draw = async (sharp, raw, cap, item, out) => {
  const { area = {}, highlights = [], pad = 16, padTop = 0, padBottom = 0 } = item;
  const lost = [
    ...highlights.filter((h) => !findText(cap.texts, h.text, h.nth)).map((h) => near(cap.texts, h.text)),
    ...(area.texts ?? []).filter((t) => !findText(cap.texts, t)).map((t) => `area: ${near(cap.texts, t)}`),
  ];
  if (lost.length) return `error: text not found: ${lost.join(' | ')}`;
  if (area.selector && !cap.selectors[area.selector]) return `error: area.selector is new, so it was not measured: ${area.selector}. Shoot again`;
  const hidden = highlights.filter((h) => {
    const hit = findText(cap.texts, h.text, h.nth);
    const start = hit.text.indexOf(strip(h.text));
    return !hit.chars.slice(start, start + strip(h.text).length).some(Boolean);
  });
  if (hidden.length) return `error: outside the capture: ${hidden.map((h) => `"${h.text}"`).join(', ')}. Add it to area.texts and shoot again`;

  const cropOf = (marks) => {
    const boxes = [
      ...(area.selector ? [cap.selectors[area.selector]] : []),
      ...(area.texts ?? []).map((t) => findText(cap.texts, t).box),
    ];
    if (!boxes.length) return [0, 0, cap.width, cap.height];
    return union([...boxes, ...marks.filter((m) => m.pill).map((m) => m.pill)]);
  };
  // The PR shows shots about 480px wide, so a wide crop needs bigger boxes and labels.
  const first = cropOf(place(cap, highlights, 1));
  const k = Math.min(2.5, Math.max(1, (first[2] - first[0]) / 700));
  const marks = place(cap, highlights, k);
  const box = cropOf(marks);

  const x = Math.max(0, box[0] - pad);
  const y = Math.max(0, box[1] - pad - padTop);
  const right = Math.min(cap.width, box[2] + pad);
  const bottom = Math.min(cap.height, box[3] + pad + padBottom);
  if (right <= x || bottom <= y) return 'error: the area is outside the capture. Shoot again';
  const cut = [['left', -box[0]], ['top', -box[1]], ['right', box[2] - cap.width], ['bottom', box[3] - cap.height]].filter(([, n]) => n > 4);

  const scale = (await sharp(raw).metadata()).width / cap.width;
  const px = (n) => Math.round(n * scale);
  const marked = await sharp(raw).composite([{ input: svgOf(cap, marks, k)(scale) }]).png().toBuffer();
  await sharp(marked).extract({ left: px(x), top: px(y), width: px(right) - px(x), height: px(bottom) - px(y) }).toFile(out);
  const ok = `ok ${Math.round(right - x)}x${Math.round(bottom - y)}`;
  return cut.length ? `${ok}, warn: content cut at the ${cut.map(([side, n]) => `${side} by ${Math.round(n)}px`).join(', ')}: set a bigger viewport and shoot again` : ok;
};

module.exports = { draw, findText, union };
