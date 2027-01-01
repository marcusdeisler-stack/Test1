import { add, addSvg, kwh, nf, percent, watts } from '/format.js';
import { autarky, barChart, chargingTable, dateKey, dayChart, historyTable, label, loadHistory, loadOf, shift, sumPv } from '/verlauf.js';

const $ = (id) => document.getElementById(id);
const IDLE_W = 10; // darunter wird kein Fluss gezeigt

const ICONS = {
  pv: '<circle cx="12" cy="12" r="4"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M19 5l-2 2M7 17l-2 2"/>',
  battery: '<rect x="6" y="5" width="12" height="17" rx="2"/><path d="M10 2h4M13 9l-3 5h4l-3 5"/>',
  grid: '<path d="M8 22 12 2l4 20M5 8h14M7 13h10M9 17l6-4M15 17l-6-4"/>',
  wallbox: '<path d="M4 16v-3l2-5h12l2 5v3zM4 13h16M6 16v3M18 16v3"/>',
  house: '<path d="M3 11 12 3l9 8M5 10v11h14V10M10 21v-6h4v6"/>',
};

// Koordinaten im Bild (1670 x 942). Leitungen laufen vom Gerät zum Hausverbrauch,
// gerade oder mit genau einem rechten Winkel.
const HOUSE = [615, 430];
const PLACES = {
  shelly: { color: 'pv', icon: 'pv', name: 'BKW Shelly', at: [168, 412], from: [190, 286], path: 'M190 286 H575 V400' },
  ecoflow: { color: 'pv', icon: 'pv', name: 'BKW EcoFlow', at: [391, 745], from: [428, 628], path: 'M428 628 H575 V460' },
  battery: { color: 'battery', icon: 'battery', name: 'Speicher', at: [1130, 316], path: 'M1130 380 H640' },
  senec: { color: 'pv', icon: 'pv', name: 'PV SENEC', at: [1130, 530], path: 'M1130 480 H640' },
  wallbox: { color: 'load', icon: 'wallbox', name: 'Wallbox', at: [1450, 750], path: 'M1450 750 H655 V460' },
  grid: { color: 'grid', icon: 'grid', name: 'Netz', at: [615, 102], path: 'M615 102 V400' },
};

function card(name, icon, [x, y], className) {
  const box = add($('scene'), 'div', `card ${className}`);
  box.style.left = `${(x / 1670) * 100}%`;
  box.style.top = `${(y / 942) * 100}%`;
  addSvg(box, 'svg', {
    viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': 1.7,
    'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true',
  }).innerHTML = ICONS[icon];
  const body = add(box, 'div');
  const title = add(body, 'span', '', name);
  return { box, body, title, name, value: add(body, 'b', '', '–') };
}

const parts = {};
for (const [id, place] of Object.entries(PLACES)) {
  const group = addSvg($('lines'), 'g', { class: `c-${place.color} idle` });
  for (const layer of ['casing', 'base', 'pulse']) addSvg(group, 'path', { d: place.path, class: layer });
  if (place.from) addSvg(group, 'circle', { cx: place.from[0], cy: place.from[1], r: 10 });
  const part = { group, ...card(place.name, place.icon, place.at, `c-${place.color}`) };
  if (id === 'battery') part.bar = add(add(part.body, 'div', 'soc'), 'i');
  if (place.color !== 'pv') part.sub = add(part.body, 'small');
  parts[id] = part;
}
const house = card('Hausverbrauch', 'house', HOUSE, 'house c-load');

const speed = (w) => (w < 200 ? '4s' : w < 1000 ? '2.6s' : w < 3000 ? '1.7s' : '1.1s');

/** toHouse: positive Leistung fließt zum Haus, null = kein Messwert. */
function show(id, toHouse, sub = '') {
  const { group, value, title, name, sub: subNode } = parts[id];
  title.textContent = name;
  const power = Math.abs(toHouse ?? 0);
  value.textContent = watts(toHouse);
  if (subNode) subNode.textContent = sub;
  group.classList.remove('still');
  group.classList.toggle('idle', power < IDLE_W);
  group.classList.toggle('reverse', (toHouse ?? 0) < 0);
  group.style.setProperty('--speed', speed(power));
}

const direction = (w, positive, negative) => (Math.abs(w) < IDLE_W ? 'ruht' : w > 0 ? positive : negative);

function render(s) {
  for (const id of ['shelly', 'ecoflow', 'senec']) show(id, s.pv.find((p) => p.id === id)?.power ?? null);
  show('grid', s.grid?.power ?? null, s.grid ? direction(s.grid.power, 'Bezug', 'Einspeisung') : '');

  const battery = s.batteries[0];
  const soc = battery?.soc ?? null;
  show('battery', battery ? -battery.power : null, battery
    ? `${soc === null ? '' : `${nf(Math.round(soc), 0)} % · `}${direction(battery.power, 'lädt', 'entlädt')}` : '');
  parts.battery.bar.style.width = `${Math.min(100, Math.max(0, soc ?? 0))}%`;

  const box = s.wallboxes[0];
  parts.wallbox.box.hidden = !box;
  parts.wallbox.group.style.display = box ? '' : 'none';
  if (box) {
    show('wallbox', -box.power, box.power >= IDLE_W ? 'lädt Auto'
      : box.connected === null ? 'ruht' : box.connected ? 'Auto verbunden' : 'kein Auto');
  }
  house.value.textContent = watts(s.house);

  tiles([
    ['Erzeugung', watts(s.pvTotal)],
    ['Gesamtverbrauch', watts(s.load)],
    [!s.grid || Math.abs(s.grid.power) < IDLE_W ? 'Netz' : s.grid.power > 0 ? 'Netzbezug' : 'Einspeisung', watts(s.grid?.power)],
    ['Autarkie', percent(s.autarky)],
  ]);
}

/** Dieselbe Grundstücksansicht mit den Energiemengen eines Tages. */
function renderEnergy(t) {
  const set = (id, main, sub, active, name = parts[id].name) => {
    const { group, value, title, sub: subNode } = parts[id];
    title.textContent = name;
    value.textContent = main;
    if (subNode) subNode.textContent = sub;
    group.classList.remove('reverse');
    group.classList.toggle('still', active);
    group.classList.toggle('idle', !active);
  };
  for (const id of ['shelly', 'ecoflow', 'senec']) set(id, kwh(t.pv[id]), '', t.pv[id] > 0);
  set('grid', kwh(t.import), `Einspeisung ${kwh(t.export)}`, t.import + t.export > 0, 'Netzbezug');
  set('battery', kwh(t.charge), `entladen ${kwh(t.discharge)}`, t.charge + t.discharge > 0, 'Speicher geladen');
  parts.wallbox.box.hidden = false;
  parts.wallbox.group.style.display = '';
  set('wallbox', kwh(t.wallbox), 'geladen', t.wallbox > 0);
  house.value.textContent = kwh(t.loadSec > 0 ? Math.max(0, t.load - t.wallbox) : null);
}

function tiles(list) {
  $('tiles').replaceChildren(...list.map(([name, value]) => {
    const div = document.createElement('div');
    add(div, 'dt', '', name);
    add(div, 'dd', '', value);
    return div;
  }));
}

const energyTiles = (t, part = false) => tiles([
  [part ? 'Erzeugung (Auswahl)' : 'Erzeugung', kwh(sumPv(t))], ['Gesamtverbrauch', kwh(loadOf(t))],
  ['Netzbezug', kwh(t.import)], ['Einspeisung', kwh(t.export)],
  ['Speicher geladen', kwh(t.charge)], ['Speicher entladen', kwh(t.discharge)],
  ['Wallbox', kwh(t.wallbox)], ['Autarkie', percent(autarky(t))],
]);

let loadedVersion;

/** Kopf- und Fußzeile, in allen Ansichten gleich. */
function renderStatus(s) {
  // Nach einem Update läuft im Browser noch die alte Seite, daher neu laden
  loadedVersion ??= s.version;
  if (s.version && s.version !== loadedVersion) location.reload();
  $('demo').hidden = !s.demo;
  $('clock').textContent = new Date(s.time).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
  $('version').textContent = s.version ? `Version ${s.version}` : '';
  warn(s.warnings);
  $('devices').replaceChildren(...s.devices.map((d) => {
    const li = document.createElement('li');
    const age = d.ageSeconds === null ? 'noch keine Daten' : d.ageSeconds < 120 ? `vor ${d.ageSeconds} s` : `vor ${Math.round(d.ageSeconds / 60)} min`;
    li.append(d.ok ? '✓ ' : '⚠ ');
    add(li, 'strong', '', d.name);
    li.append(` ${[age, d.note, d.error].filter(Boolean).join(' · ')}`);
    return li;
  }));
}

function warn(messages) {
  $('warnings').hidden = !messages.length;
  $('warnings').textContent = messages.map((m) => `⚠ ${m}`).join('\n');
}

async function loadState() {
  const res = await fetch('/api/state', { signal: AbortSignal.timeout(5000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

const VIEWS = ['aktuell', 'heute', 'historie', 'wallbox'];
let view = 'aktuell';
let range = 'month';
let date = null; // angezeigter Zeitraum in "Historische Daten"
let shown = 0; // verhindert, dass eine späte Antwort eine neuere Ansicht überschreibt
let redraw = () => {};

const SOURCES = ['shelly', 'ecoflow', 'senec'];
const STORE = 'stromfluss-ausgeblendet';
/** In "Historische Daten" abgewählte Anlagen, gemerkt je Browser. */
const off = new Set();
try {
  for (const id of JSON.parse(localStorage.getItem(STORE)) ?? []) if (SOURCES.includes(id)) off.add(id);
} catch { /* ohne Speicher gilt die Auswahl bis zum Neuladen */ }

const pick = (item) => ({ ...item, pv: Object.fromEntries(Object.entries(item.pv).filter(([id]) => !off.has(id))) });

function renderSources(totals) {
  const box = $('sources');
  if (!box.children.length) {
    for (const id of SOURCES) {
      const button = add(box, 'button');
      button.type = 'button';
      add(button, 'span', '', parts[id].name);
      add(button, 'small');
      button.addEventListener('click', () => {
        if (!off.delete(id)) off.add(id);
        try {
          localStorage.setItem(STORE, JSON.stringify([...off]));
        } catch { /* siehe oben */ }
        refresh();
      });
    }
  }
  SOURCES.forEach((id, i) => {
    box.children[i].setAttribute('aria-pressed', !off.has(id));
    box.children[i].lastChild.textContent = kwh(totals.pv[id]);
  });
}

/** Erzeugung je kWp, damit verschieden große Anlagen vergleichbar sind. */
function renderYield(totals, kwp) {
  const rows = SOURCES.filter((id) => !off.has(id)).map((id) => {
    const wh = totals.pv[id] ?? null;
    return { name: parts[id].name, wh, size: kwp[id] ?? null, value: wh !== null && kwp[id] ? wh / 1000 / kwp[id] : null };
  });
  if (rows.length > 1 && rows.every((r) => r.value !== null)) {
    const wh = rows.reduce((a, r) => a + r.wh, 0);
    const size = rows.reduce((a, r) => a + r.size, 0);
    rows.push({ name: 'Zusammen', wh, size, value: wh / 1000 / size, all: true });
  }
  const max = Math.max(...rows.map((r) => r.value ?? 0), 0);
  const list = $('yield-rows');
  list.replaceChildren();
  if (!rows.length) add(list, 'li', 'note', 'Keine Anlage ausgewählt.');
  for (const r of rows) {
    const li = add(list, 'li', r.all ? 'all' : '');
    const name = add(li, 'div', 'who', r.name);
    add(name, 'small', '', `${r.size === null ? 'Modulleistung fehlt' : `${r.size.toLocaleString('de-DE', { maximumFractionDigits: 3 })} kWp`} · ${kwh(r.wh)}`);
    add(add(li, 'div', 'track'), 'i').style.width = max > 0 ? `${((r.value ?? 0) / max) * 100}%` : '0';
    add(li, 'strong', '', r.value === null ? '–' : `${nf(r.value, r.value >= 100 ? 0 : r.value >= 10 ? 1 : 2)} kWh/kWp`);
  }
  // Anlagen mit deutlich kürzerer Aufzeichnung nicht stillschweigend vergleichen
  const slots = totals.slots ?? {};
  const most = Math.max(...Object.values(slots), 0);
  const gaps = SOURCES.filter((id) => !off.has(id) && most > 0 && (slots[id] ?? 0) / most < 0.9);
  $('yield-gaps').hidden = !gaps.length;
  $('yield-gaps').textContent = gaps.length ? `Vergleich eingeschränkt: ${gaps
    .map((id) => `${parts[id].name} hat nur für ${percent((slots[id] ?? 0) / most)} der aufgezeichneten Zeit Werte`).join(', ')}.` : '';
  if (!$('plants').open) {
    for (const input of $('plants-form').querySelectorAll('input')) input.value = kwp[input.name]?.toLocaleString('de-DE', { maximumFractionDigits: 3 }) ?? '';
  }
}

async function showHistory() {
  const mine = ++shown;
  const today = view === 'heute';
  const local = dateKey(new Date());
  date ??= local.slice(0, { day: 10, month: 7, year: 4, all: 0 }[range]);
  const h = await loadHistory(today ? 'day' : range, today ? local : date);
  if (mine !== shown) return;

  // Auswahl der Anlagen gilt nur in "Historische Daten"
  const part = !today && off.size > 0;
  if (!today) renderSources(h.totals);
  if (part) {
    h.items = h.items.map(pick);
    h.totals = pick(h.totals);
  }
  $('sources-note').hidden = !part;
  $('legend-pv').textContent = part ? 'Erzeugung (Auswahl)' : 'Erzeugung';
  energyTiles(h.totals, part);
  if (today) renderEnergy(h.totals);
  const kind = today ? 'day' : range;
  const has = h.items.some((i) => i.sec > 0);
  const open = (key) => {
    range = { 4: 'year', 7: 'month', 10: 'day' }[key.length];
    date = key;
    refresh();
  };
  $('chart-title').textContent = kind === 'day' ? 'Leistung über den Tag' : 'Energie';
  $('empty').textContent = 'Für diesen Zeitraum gibt es noch keine Aufzeichnung.';
  $('empty').hidden = has;
  $('chart').hidden = !has;
  redraw = () => {
    if (!has) return;
    if (kind === 'day') dayChart($('chart'), h.date, h.items);
    else barChart($('chart'), kind, h.date, h.items, open);
  };
  redraw();

  if (today) return;
  renderPeriod(h);
  $('yield').hidden = !has;
  if (has) renderYield(h.totals, h.kwp ?? {});
  $('table-box').hidden = !has;
  historyTable($('table'), range, h.items, open);
}

async function showCharging() {
  const mine = ++shown;
  date ??= dateKey(new Date()).slice(0, { day: 10, month: 7, year: 4, all: 0 }[range]);
  const c = await loadHistory(range, date, 'charging');
  if (mine !== shown) return;
  const all = c.items.length;
  const count = all - c.excluded.count;
  tiles([
    ['Geladene Energie', `${nf(c.total, 2)} kWh`], ['Ladevorgänge', String(count)],
    ['Durchschnitt je Ladevorgang', count ? `${nf(c.total / count, 2)} kWh` : '–'],
    ['Privat, nicht gezählt', `${nf(c.excluded.kwh, 2)} kWh`],
  ]);
  renderPeriod(c);
  $('empty').textContent = 'In diesem Zeitraum wurde kein Ladevorgang aufgezeichnet.';
  $('chart-box').hidden = all > 0;
  $('empty').hidden = false;
  $('table-box').hidden = !all;
  $('table').classList.add('charging');
  $('hint').textContent = `Energie berechnet aus der gemeldeten Leistung der Wallbox, kein geeichter Messwert.${
    c.items.some((s) => s.incomplete) ? ' * Zeitweise fehlten Messwerte, die tatsächliche Energie kann höher sein.' : ''}`;
  $('pdf').href = `/api/charging.pdf?${new URLSearchParams({ range, date })}`;
  chargingTable($('table'), c, (id, value) => change('charging/private', { id, private: value }));
  // Offenes Formular nicht unter den Fingern verändern
  if ($('meter').open) return;
  const at = $('meter-at');
  at.replaceChildren();
  add(at, 'option', '', 'ab jetzt').value = '';
  for (const s of [...c.items].reverse()) {
    add(at, 'option', '', `zu Beginn des Ladevorgangs ${new Date(s.start).toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' })}`).value = s.id;
  }
}

/** Änderung speichern und die Ansicht neu laden. */
async function change(what, body) {
  try {
    const res = await fetch(`/api/${what}`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
    });
    if (!res.ok) throw new Error(await res.text());
  } catch (err) {
    alert(`Nicht gespeichert: ${err.message}`);
  }
  await refresh();
}

/** Deutsche Schreibweise: Punkt trennt Tausender, Komma die Nachkommastellen. Leer wird null. */
function number(input) {
  const text = input.trim();
  return text ? Number(text.includes(',') ? text.replaceAll('.', '').replace(',', '.') : text) : null;
}

$('plants-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const values = Object.fromEntries([...new FormData(e.target)].map(([id, text]) => [id, number(text)]));
  if (Object.values(values).some((v) => v !== null && !(v > 0 && v <= 100))) {
    return alert('Bitte die Leistung in kWp eingeben, zum Beispiel 0,86 für zwei Module mit je 430 Wp');
  }
  $('plants').open = false;
  await change('plants', values);
});

$('meter-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const kwhValue = number($('meter-kwh').value);
  if (kwhValue === null || !(kwhValue >= 0)) return alert('Bitte eine Zahl eingeben, zum Beispiel 525,3');
  $('meter').open = false;
  await change('charging/meter', { kwh: kwhValue, id: $('meter-at').value || null });
});

/** Zeitraumwahl, gemeinsam für Historische Daten und Wallbox. */
function renderPeriod(h) {
  for (const button of document.querySelectorAll('[data-range]')) button.setAttribute('aria-pressed', button.dataset.range === range);
  $('period-label').textContent = date ? label(date) : 'Gesamt';
  $('since').textContent = h.first ? `Aufzeichnung seit ${label(h.first)}` : '';
  $('prev').disabled = !h.first || range === 'all' || date <= h.first.slice(0, date.length);
  $('next').disabled = range === 'all' || date >= h.today.slice(0, date.length);
}

async function refresh() {
  try {
    const state = await loadState();
    renderStatus(state);
    if (view === 'aktuell') render(state);
    else if (view === 'wallbox') await showCharging();
    else await showHistory();
    document.body.classList.remove('stale');
  } catch {
    warn(['Keine Verbindung zum Stromfluss-Server, angezeigte Werte sind veraltet']);
    document.body.classList.add('stale');
  }
}

let timer;
async function loop() {
  clearTimeout(timer);
  await refresh();
  clearTimeout(timer);
  timer = setTimeout(loop, view === 'aktuell' ? 2000 : 30_000);
}

function switchView() {
  const wanted = location.hash.slice(1);
  view = VIEWS.includes(wanted) ? wanted : 'aktuell';
  shown += 1;
  for (const link of document.querySelectorAll('#views a')) {
    if (link.hash === `#${view}`) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
  parts.battery.bar.parentElement.hidden = view !== 'aktuell';
  const wallbox = view === 'wallbox';
  $('sources').hidden = view !== 'historie';
  $('yield').hidden = true;
  $('sources-note').hidden = true;
  const picker = wallbox || view === 'historie';
  $('scene').hidden = picker;
  $('period').hidden = !picker;
  $('chart-box').hidden = view === 'aktuell' || wallbox;
  $('chart-box').querySelector('header').hidden = wallbox;
  $('chart').hidden = wallbox;
  $('pdf').hidden = $('hint').hidden = $('meter').hidden = !wallbox;
  $('table').classList.remove('charging');
  redraw = () => {};
  $('table-box').hidden = true;
  loop();
}

for (const button of document.querySelectorAll('[data-range]')) {
  button.addEventListener('click', () => {
    const next = button.dataset.range;
    const length = { day: 10, month: 7, year: 4, all: 0 }[next];
    // beim Hineinzoomen auf den aktuellen Zeitraum springen, beim Herauszoomen den Bezug behalten
    date = date && date.length >= length ? date.slice(0, length) : null;
    range = next;
    refresh();
  });
}
for (const [id, step] of [['prev', -1], ['next', 1]]) {
  $(id).addEventListener('click', () => { date = shift(range, date, step); refresh(); });
}
addEventListener('hashchange', switchView);
new ResizeObserver(() => redraw()).observe($('chart-box'));
switchView();
