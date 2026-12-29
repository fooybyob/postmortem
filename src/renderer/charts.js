import { day, h, plural } from './dom.js';

let tip;
function showTip(x, y, lines) {
  tip ??= document.body.appendChild(h('div.tip', { role: 'tooltip' }));
  tip.replaceChildren(...lines.map((line, i) => h(i ? 'div' : 'strong', line)));
  tip.classList.add('show');
  const { width, height } = tip.getBoundingClientRect();
  tip.style.left = `${Math.min(innerWidth - width - 8, Math.max(8, x - width / 2))}px`;
  tip.style.top = `${y - height - 14 < 8 ? y + 18 : y - height - 14}px`;
}
export const hideTip = () => tip?.classList.remove('show');
// A finger that scrolls never says it left the bar it touched.
for (const event of ['scroll', 'pointerdown', 'pointercancel']) addEventListener(event, hideTip, { capture: true, passive: true });

/** Redraws whenever its box changes size. */
function responsive(className, height, draw) {
  const box = h('div', { class: className, style: { height: `${height}px` } });
  let last = 0;
  new ResizeObserver(() => {
    const width = Math.round(box.clientWidth);
    if (width && width !== last) {
      last = width;
      box.replaceChildren(draw(width, height));
    }
  }).observe(box);
  return box;
}

function niceSteps(min, max, count = 4) {
  const span = max - min || 1;
  const raw = span / count;
  const power = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((k) => k * power).find((k) => k >= raw);
  const lo = Math.floor(min / step) * step;
  const ticks = [];
  for (let v = lo; ; v += step) {
    ticks.push(v);
    if (v >= max) return ticks;
  }
}

/**
 * One measure, game by game. Games are spaced evenly, because months without games would
 * otherwise squeeze everything else together; the dates below say when they were played.
 */
export function trend({ points, smooth, format, label, dots = true, max = Infinity, onPick }) {
  return responsive('chart', 230, (width, height) => {
    const pad = { l: 42, r: 14, t: 12, b: 26 };
    const values = points.map((p) => p.value);
    let ticks = niceSteps(Math.min(...values), Math.min(max, Math.max(...values)));
    ticks = ticks.filter((t) => t <= max);
    const [lo, hi] = [ticks[0], ticks.at(-1)];
    const x = (i) => pad.l + (points.length === 1 ? 0.5 : i / (points.length - 1)) * (width - pad.l - pad.r);
    const y = (v) => pad.t + (1 - (v - lo) / (hi - lo || 1)) * (height - pad.t - pad.b);
    const line = smooth ?? values;
    const svg = h('svg', { width, height, role: 'img', 'aria-label': label });
    for (const t of ticks) {
      svg.append(h('line.grid', { x1: pad.l, x2: width - pad.r, y1: y(t), y2: y(t) }), h('text.axis', { x: pad.l - 8, y: y(t) + 4, 'text-anchor': 'end' }, format(t)));
    }
    const labels = Math.min(points.length, Math.max(2, Math.floor(width / 190)));
    for (let k = 0; k < labels; k++) {
      const i = labels === 1 ? 0 : Math.round((k * (points.length - 1)) / (labels - 1));
      svg.append(h('text.axis', { x: x(i), y: height - 6, 'text-anchor': k === 0 ? 'start' : k === labels - 1 ? 'end' : 'middle' }, day(points[i].at)));
    }
    if (dots) for (const [i, p] of points.entries()) svg.append(h('circle.dot', { cx: x(i), cy: y(p.value), r: 2.5 }));
    svg.append(h('polyline.line', { points: line.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ') }));
    const cross = h('line.cross', { y1: pad.t, y2: height - pad.b, visibility: 'hidden' });
    const ring = h('circle.ring', { r: 4.5, visibility: 'hidden' });
    svg.append(cross, ring);
    const nearest = (e) => {
      const px = e.clientX - svg.getBoundingClientRect().left;
      return Math.max(0, Math.min(points.length - 1, Math.round(((px - pad.l) / (width - pad.l - pad.r)) * (points.length - 1))));
    };
    svg.addEventListener('pointermove', (e) => {
      const i = nearest(e);
      const p = points[i];
      for (const [k, v] of Object.entries({ x1: x(i), x2: x(i), visibility: 'visible' })) cross.setAttribute(k, v);
      for (const [k, v] of Object.entries({ cx: x(i), cy: y(p.value), visibility: 'visible' })) ring.setAttribute(k, v);
      const box = svg.getBoundingClientRect();
      showTip(box.left + x(i), box.top + y(p.value), [format(p.value), ...(smooth ? [`Last 10 games: ${format(smooth[i])}`] : []), `${p.game.white.name} – ${p.game.black.name}`, day(p.at)]);
    });
    svg.addEventListener('pointerleave', () => { hideTip(); cross.setAttribute('visibility', 'hidden'); ring.setAttribute('visibility', 'hidden'); });
    if (onPick) { svg.style.cursor = 'pointer'; svg.addEventListener('click', (e) => { hideTip(); onPick(points[nearest(e)]); }); }
    return svg;
  });
}

/** Win / draw / loss shares, one row per group. */
export function resultBars(rows) {
  return h('div.results', rows.map((r) => h('div.result-row',
    h('div.result-name', r.label, h('span', plural(r.games, 'game'))),
    h('div.stack', { role: 'img', 'aria-label': `${r.label}: ${r.win} won, ${r.draw} drawn, ${r.loss} lost` },
      [['win', 'Won'], ['draw', 'Drawn'], ['loss', 'Lost']].filter(([k]) => r[k]).map(([k, name]) => {
        const share = (100 * r[k]) / r.games;
        const text = share >= 9 ? `${share.toFixed(0)}%` : '';
        return h('div.part', {
          class: k, style: { 'flex-grow': r[k] },
          onpointermove: (e) => showTip(e.clientX, e.clientY, [`${name} ${r[k]} of ${r.games}`, `${share.toFixed(1)}%`]),
          onpointerleave: hideTip,
        }, text);
      })),
  )), h('div.legend', h('span.key.win', 'Won'), h('span.key.draw', 'Drawn'), h('span.key.loss', 'Lost')));
}

/** Plain horizontal bars for one measure. */
export function bars(rows, format) {
  const top = Math.max(...rows.map((r) => r.value ?? 0), 0.0001);
  return h('div.bars', rows.map((r) => h('div.bar-row',
    h('div.bar-name', r.label),
    h('div.bar-track', h('div.bar', { style: { width: `${(100 * (r.value ?? 0)) / top}%` }, class: r.tone ?? '' })),
    h('div.bar-value', r.value == null ? '–' : format(r.value), r.note && h('span', r.note)),
  )));
}

/** White's chances through the game. */
export function gameGraph({ chances, moves, labels, onPick }) {
  let current = 0;
  let mark;
  let place;
  const box = responsive('graph', innerHeight <= 900 ? 60 : 96, (width, height) => {
    const x = (i) => (i / Math.max(1, chances.length - 1)) * width;
    const y = (c) => (1 - c) * height;
    const line = chances.map((c, i) => `${x(i).toFixed(1)},${y(c).toFixed(1)}`).join(' ');
    const svg = h('svg', { width, height, role: 'img', 'aria-label': "White's winning chances through the game" },
      h('rect.black-area', { width, height }),
      h('polygon.white-area', { points: `0,${height} ${line} ${width},${height}` }),
      h('line.half', { x1: 0, x2: width, y1: height / 2, y2: height / 2 }));
    moves.forEach((m, i) => {
      if (['blunder', 'mistake', 'miss', 'great', 'brilliant'].includes(m.rating)) svg.append(h('circle.moment', { class: m.rating, cx: x(i + 1), cy: Math.min(height - 4, Math.max(4, y(chances[i + 1]))), r: 4 }));
    });
    mark = h('line.now', { y1: 0, y2: height });
    place = () => { mark.setAttribute('x1', x(current)); mark.setAttribute('x2', x(current)); };
    place();
    svg.append(mark);
    const nearest = (e) => Math.max(0, Math.min(chances.length - 1, Math.round(((e.clientX - svg.getBoundingClientRect().left) / width) * (chances.length - 1))));
    svg.addEventListener('pointermove', (e) => {
      const i = nearest(e);
      const r = svg.getBoundingClientRect();
      showTip(r.left + x(i), r.top + 6, labels(i));
    });
    svg.addEventListener('pointerleave', hideTip);
    svg.addEventListener('click', (e) => onPick(nearest(e)));
    return svg;
  });
  return { node: box, go: (i) => { current = i; place?.(); } };
}
