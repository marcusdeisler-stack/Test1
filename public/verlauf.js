import { add, addSvg, kwh, nf, percent, watts } from '/format.js';

const FIVE_MIN = 5 * 60_000;
export const sumPv = (item) => Object.values(item.pv).reduce((a, b) => a + b, 0);
export const loadOf = (item) => (item.loadSec > 0 ? item.load : null);
export const autarky = (item) => (item.load > 0 ? item.own / item.load : null);

export async function loadHistory(range, date = '', source = 'history') {
  const res = await fetch(`/api/${source}?${new URLSearchParams({ range, date })}`, { signal: AbortSignal.timeout(10_000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

const localDate = (key) => {
  const [y, m = 1, d = 1] = key.split('-').map(Number);
  return new Date(y, m - 1, d);
};
const pad = (n) => String(n).padStart(2, '0');
export const dateKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const show = (date, options) => date.toLocaleDateString('de-DE', options);
const clock = (t) => new Date(t).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });

/** Beschriftung eines Zeitraums, lang für Titel und Tabelle, kurz für die Achse. */
export function label(key, short = false) {
  const parts = key.split('-').length;
  if (parts === 1) return key;
  if (parts === 2) return show(localDate(key), short ? { month: 'short' } : { month: 'long', year: 'numeric' });
  return short ? String(Number(key.slice(8))) : show(localDate(key), { weekday: 'short', day: '2-digit', month: '2-digit', year: 'numeric' });
}

export function shift(range, date, step) {
  const d = localDate(date);
  if (range === 'day') d.setDate(d.getDate() + step);
  else if (range === 'month') d.setMonth(d.getMonth() + step);
  else d.setFullYear(d.getFullYear() + step);
  return dateKey(d).slice(0, date.length);
}

/** Runde Achsenschritte, höchstens fünf. */
function ticks(max) {
  const raw = Math.max(max, 1e-9) / 4;
  const base = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].find((f) => f * base >= raw) * base;
  const list = [];
  for (let v = 0; v < max + step * 0.999; v += step) list.push(v);
  return list;
}

function frame(host, unit, max, summary) {
  host.replaceChildren();
  const W = Math.max(300, host.clientWidth);
  const H = W < 500 ? 230 : 300;
  const box = { W, H, left: 44, right: W - 8, top: 26, bottom: H - 26 };
  const svg = addSvg(host, 'svg', { viewBox: `0 0 ${W} ${H}`, width: W, height: H, role: 'img', 'aria-label': summary });
  const list = ticks(max);
  const top = list.at(-1) || 1;
  const y = (v) => box.bottom - (v / top) * (box.bottom - box.top);
  addSvg(svg, 'text', { x: 0, y: 12, class: 'axis' }, unit);
  for (const v of list) {
    addSvg(svg, 'line', { x1: box.left, x2: box.right, y1: y(v), y2: y(v), class: v ? 'gridline' : 'baseline' });
    addSvg(svg, 'text', { x: box.left - 8, y: y(v) + 4, class: 'axis end' }, v.toLocaleString('de-DE', { maximumFractionDigits: 2 }));
  }
  const tip = add(host, 'div', 'tip');
  tip.hidden = true;
  return { svg, box, y, tip };
}

function placeTip(tip, x, W, title, rows) {
  tip.replaceChildren();
  add(tip, 'b', '', title);
  for (const [color, name, value] of rows) {
    const row = add(tip, 'div');
    if (color) add(row, 'i', color);
    add(row, 'span', '', name);
    add(row, 'strong', '', value);
  }
  tip.hidden = false;
  // neben die Stelle setzen, damit sie sichtbar bleibt
  const space = tip.offsetWidth + 22;
  tip.style.left = `${x + space <= W ? x + 22 : Math.max(0, x - space)}px`;
}

/** Leistungskurve eines Tages aus 5-Minuten-Abschnitten. */
export function dayChart(host, date, items) {
  const start = localDate(date).getTime();
  const end = localDate(shift('day', date, 1)).getTime();
  const points = items.filter((b) => b.sec > 0).map((b) => ({
    b, t: b.t + FIVE_MIN / 2, pv: (sumPv(b) * 3600) / b.sec, load: b.loadSec > 0 ? (b.load * 3600) / b.loadSec : null,
  }));
  const max = Math.max(1000, ...points.flatMap((p) => [p.pv, p.load ?? 0])) / 1000;
  const { svg, box, y, tip } = frame(host, 'kW', max, `Leistung am ${label(date)}`);
  const x = (t) => box.left + ((t - start) / (end - start)) * (box.right - box.left);
  const step = box.W < 500 ? 6 : 3;
  for (let h = 0; h <= 24; h += step) {
    const t = h === 24 ? end : new Date(localDate(date)).setHours(h);
    addSvg(svg, 'text', { x: x(t), y: box.bottom + 18, class: `axis ${h === 24 ? 'end' : h === 0 ? '' : 'mid'}` }, pad(h));
  }
  // Bei Messlücken wird die Linie unterbrochen
  const runs = (key) => {
    const list = [];
    let prev = null;
    for (const p of points) {
      if (p[key] === null) { prev = null; continue; }
      if (!prev || p.t - prev.t > FIVE_MIN * 1.5) list.push([]);
      list.at(-1).push(`${x(p.t).toFixed(1)} ${y(p[key] / 1000).toFixed(1)}`);
      prev = p;
    }
    return list;
  };
  for (const run of runs('pv')) {
    const x0 = run[0].split(' ')[0];
    const x1 = run.at(-1).split(' ')[0];
    addSvg(svg, 'path', { d: `M${x0} ${box.bottom} L${run.join(' L')} L${x1} ${box.bottom} Z`, class: 'area' });
    addSvg(svg, 'path', { d: `M${run.join(' L')}`, class: 'curve pv' });
  }
  for (const run of runs('load')) addSvg(svg, 'path', { d: `M${run.join(' L')}`, class: 'curve load' });

  const cross = addSvg(svg, 'line', { y1: box.top, y2: box.bottom, class: 'cross', visibility: 'hidden' });
  const leave = () => { tip.hidden = true; cross.setAttribute('visibility', 'hidden'); };
  svg.addEventListener('pointerleave', leave);
  const move = (e) => {
    if (!points.length) return;
    const px = e.clientX - svg.getBoundingClientRect().left;
    const p = points.reduce((a, b) => (Math.abs(x(b.t) - px) < Math.abs(x(a.t) - px) ? b : a));
    cross.setAttribute('visibility', 'visible');
    cross.setAttribute('x1', x(p.t));
    cross.setAttribute('x2', x(p.t));
    const w = (wh) => watts((wh * 3600) / p.b.sec);
    placeTip(tip, x(p.t), box.W, `${clock(p.b.t)} – ${clock(p.b.t + FIVE_MIN)}`, [
      ['pv', 'Erzeugung', watts(p.pv)], ['load', 'Verbrauch', watts(p.load)],
      ['', 'Netzbezug', w(p.b.import)], ['', 'Einspeisung', w(p.b.export)],
      ...(p.b.soc === null ? [] : [['', 'Speicher', `${nf(Math.round(p.b.soc), 0)} %`]]),
    ]);
  };
  svg.addEventListener('pointermove', move);
  svg.addEventListener('pointerdown', move);
}

/** Balkenpaare Erzeugung/Verbrauch je Tag, Monat oder Jahr. */
export function barChart(host, range, date, items, open) {
  let keys = items.map((i) => i.key);
  if (range === 'month') {
    const [yy, mm] = date.split('-').map(Number);
    keys = Array.from({ length: new Date(yy, mm, 0).getDate() }, (_, i) => `${date}-${pad(i + 1)}`);
  } else if (range === 'year') {
    keys = Array.from({ length: 12 }, (_, i) => `${date}-${pad(i + 1)}`);
  }
  const byKey = new Map(items.map((i) => [i.key, i]));
  const max = Math.max(1000, ...items.flatMap((i) => [sumPv(i), i.load])) / 1000;
  const { svg, box, y, tip } = frame(host, 'kWh', max, `Erzeugung und Verbrauch, ${date ? label(date) : 'gesamt'}`);
  const slot = (box.right - box.left) / Math.max(keys.length, 1);
  const w = Math.min(24, Math.max(2, slot * 0.36));
  const every = Math.ceil(26 / slot);
  svg.addEventListener('pointerleave', () => { tip.hidden = true; });

  keys.forEach((key, i) => {
    const mid = box.left + slot * (i + 0.5);
    if (i % every === 0) addSvg(svg, 'text', { x: mid, y: box.bottom + 18, class: 'axis mid' }, label(key, true));
    const item = byKey.get(key);
    if (!item) return;
    const bar = (wh, left, color) => {
      const top = y(wh / 1000);
      const h = box.bottom - top;
      if (h < 0.5) return;
      const r = Math.min(4, w / 2, h);
      addSvg(svg, 'path', {
        class: `bar ${color}`,
        d: `M${left} ${box.bottom} V${top + r} Q${left} ${top} ${left + r} ${top} H${left + w - r} Q${left + w} ${top} ${left + w} ${top + r} V${box.bottom} Z`,
      });
    };
    bar(sumPv(item), mid - w - 1, 'pv');
    bar(item.load, mid + 1, 'load');
    const hit = addSvg(svg, 'rect', { x: mid - slot / 2, y: box.top, width: slot, height: box.bottom - box.top, class: 'hit' });
    hit.addEventListener('pointerenter', () => placeTip(tip, mid, box.W, label(key), [
      ['pv', 'Erzeugung', kwh(sumPv(item))], ['load', 'Verbrauch', kwh(loadOf(item))],
      ['', 'Netzbezug', kwh(item.import)], ['', 'Einspeisung', kwh(item.export)], ['', 'Autarkie', percent(autarky(item))],
    ]));
    hit.addEventListener('click', () => open(key));
  });
}

/** Tabelle zum Diagramm; Tage werden stundenweise zusammengefasst. */
export function historyTable(table, range, items, open) {
  let rows = items.map((item) => ({ item, name: label(item.key ?? ''), key: item.key }));
  if (range === 'day') {
    const hours = new Map();
    for (const b of items) {
      const name = `${pad(new Date(b.t).getHours())}:00`;
      const sum = hours.get(name) ?? { pv: {}, import: 0, export: 0, load: 0, own: 0, loadSec: 0 };
      for (const k of ['import', 'export', 'load', 'own', 'loadSec']) sum[k] += b[k];
      for (const [id, wh] of Object.entries(b.pv)) sum.pv[id] = (sum.pv[id] ?? 0) + wh;
      hours.set(name, sum);
    }
    rows = [...hours].map(([name, item]) => ({ item, name }));
  }
  table.replaceChildren();
  const head = add(add(table, 'thead'), 'tr');
  for (const title of ['Zeitraum', 'Erzeugung', 'Verbrauch', 'Netzbezug', 'Einspeisung', 'Autarkie']) add(head, 'th', '', title).scope = 'col';
  const body = add(table, 'tbody');
  for (const { item, name, key } of rows.reverse()) {
    const tr = add(body, 'tr');
    const th = add(tr, 'th');
    th.scope = 'row';
    if (key) add(th, 'button', 'link', name).addEventListener('click', () => open(key));
    else th.textContent = name;
    for (const v of [kwh(sumPv(item)), kwh(loadOf(item)), kwh(item.import), kwh(item.export), percent(autarky(item))]) add(tr, 'td', '', v);
  }
}

export function duration(ms) {
  const min = Math.round(ms / 60_000);
  return `${Math.floor(min / 60)}:${pad(min % 60)} h`;
}

/** Ladevorgänge mit Summe; der Haken entscheidet, ob ein Vorgang zählt. */
export function chargingTable(table, { items, total, meter }, setPrivate) {
  const when = (t) => `${show(new Date(t), { day: '2-digit', month: '2-digit', year: 'numeric' })} ${clock(t)}`;
  // Ende am selben Tag: Uhrzeit genügt
  const until = (s) => (dateKey(new Date(s.start)) === dateKey(new Date(s.end)) ? clock(s.end)
    : `${show(new Date(s.end), { day: '2-digit', month: '2-digit' })} ${clock(s.end)}`);
  const energy = (n) => `${nf(n, 2)} kWh`;
  table.replaceChildren();
  const head = add(add(table, 'thead'), 'tr');
  for (const title of ['Zählt', 'Beginn', 'Ende', 'Dauer', 'Energie']) {
    const th = add(head, 'th', '', title);
    th.scope = 'col';
    if (meter && (title === 'Beginn' || title === 'Ende')) add(th, 'small', '', 'Zähler, berechnet');
  }
  const body = add(table, 'tbody');
  for (const s of [...items].reverse()) {
    const tr = add(body, 'tr', s.private ? 'private' : '');
    const box = add(add(tr, 'td'), 'input');
    box.type = 'checkbox';
    box.checked = !s.private;
    box.setAttribute('aria-label', `Ladevorgang vom ${when(s.start)} berücksichtigen`);
    box.addEventListener('change', () => setPrivate(s.id, !box.checked));
    const start = add(tr, 'th', '', when(s.start));
    start.scope = 'row';
    const end = add(tr, 'td', '', `${s.active ? 'lädt noch' : until(s)}${s.incomplete ? ' *' : ''}`);
    if (meter) {
      add(start, 'small', '', energy(s.meterStart));
      add(end, 'small', '', energy(s.meterEnd));
    }
    add(tr, 'td', '', duration(s.end - s.start));
    const cell = add(tr, 'td', '', energy(s.kwh));
    if (s.private) add(cell, 'small', '', 'privat');
  }
  const foot = add(add(table, 'tfoot'), 'tr');
  add(foot, 'td');
  add(foot, 'th', '', 'Summe').scope = 'row';
  add(foot, 'td');
  add(foot, 'td');
  add(foot, 'td', '', energy(total));
}
