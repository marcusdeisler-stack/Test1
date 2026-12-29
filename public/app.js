const $ = (id) => document.getElementById(id);
const flow = $('flow');
const HOUSE = { x: 200, y: 212, r: 52 };
const R = 40;
const IDLE_W = 10; // darunter wird kein Fluss gezeigt

const nf = (n, digits) => n.toLocaleString('de-DE', { minimumFractionDigits: digits, maximumFractionDigits: digits });
function watts(w) {
  if (w === null || w === undefined) return '–';
  const abs = Math.abs(w);
  return abs >= 1000 ? `${nf(abs / 1000, 2)} kW` : `${nf(Math.round(abs), 0)} W`;
}

function el(tag, attrs, parent) {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  parent.append(node);
  return node;
}

const direction = (power, positive, negative) =>
  Math.abs(power) < IDLE_W ? 'ruht' : power > 0 ? positive : negative;

/** `toHouse`: positive Leistung fließt zum Haus. */
function nodesFrom(s) {
  const top = s.pv.map((p) => ({
    key: `pv-${p.id}`, kind: 'pv', title: `PV ${p.name}`, power: p.power, toHouse: p.power, sub: '',
  }));
  const bottom = [];
  if (s.grid) {
    bottom.push({
      key: 'grid', kind: 'grid', title: 'Netz', power: s.grid.power, toHouse: s.grid.power,
      sub: direction(s.grid.power, 'Bezug', 'Einspeisung'),
    });
  }
  for (const b of s.batteries) {
    const soc = b.soc === null ? '' : `${nf(Math.round(b.soc), 0)} % · `;
    bottom.push({
      key: `bat-${b.id}`, kind: 'battery', title: `Akku ${b.name}`, power: b.power, toHouse: -b.power,
      sub: soc + direction(b.power, 'lädt', 'entlädt'),
    });
  }
  for (const w of s.wallboxes) {
    bottom.push({
      key: `wb-${w.id}`, kind: 'wallbox', title: 'Wallbox', power: w.power, toHouse: -w.power,
      sub: w.power >= IDLE_W ? 'lädt Auto' : w.connected === null ? 'ruht' : w.connected ? 'Auto verbunden' : 'kein Auto',
    });
  }
  const place = (row, y) => row.forEach((n, i) => { n.x = (400 * (i + 1)) / (row.length + 1); n.y = y; });
  place(top, 66);
  place(bottom, 344);
  return [...top, ...bottom];
}

let layout = '';
let parts = {};
function build(nodes) {
  flow.replaceChildren();
  parts = {};
  for (const n of nodes) {
    const line = { x1: n.x, y1: n.y, x2: HOUSE.x, y2: HOUSE.y };
    el('line', { ...line, class: 'track' }, flow);
    parts[n.key] = { stream: el('line', { ...line, class: `stream ${n.kind}` }, flow) };
  }
  for (const n of nodes) {
    const p = parts[n.key];
    el('circle', { cx: n.x, cy: n.y, r: R, class: `ring ${n.kind}` }, flow);
    p.value = el('text', { x: n.x, y: n.y + 5 }, flow);
    const above = n.kind === 'pv';
    el('text', { x: n.x, y: above ? n.y - R - 9 : n.y + R + 18, class: 'sub' }, flow).textContent = n.title;
    if (!above) p.sub = el('text', { x: n.x, y: n.y + R + 34, class: 'sub' }, flow);
  }
  el('circle', { cx: HOUSE.x, cy: HOUSE.y, r: HOUSE.r, class: 'ring house' }, flow);
  el('text', { x: HOUSE.x, y: HOUSE.y - 14, class: 'sub' }, flow).textContent = 'Haus';
  parts.house = { value: el('text', { x: HOUSE.x, y: HOUSE.y + 12, class: 'big' }, flow) };
}

function speed(power) {
  const w = Math.abs(power);
  return w < 200 ? '4s' : w < 1000 ? '2.4s' : w < 3000 ? '1.4s' : '0.8s';
}

function render(s) {
  const nodes = nodesFrom(s);
  const key = nodes.map((n) => n.key).join();
  if (key !== layout || !parts.house) { build(nodes); layout = key; }
  for (const n of nodes) {
    const p = parts[n.key];
    p.value.textContent = watts(n.power);
    if (p.sub) p.sub.textContent = n.sub;
    p.stream.classList.toggle('idle', Math.abs(n.power) < IDLE_W);
    p.stream.classList.toggle('reverse', n.toHouse < 0);
    p.stream.style.setProperty('--speed', speed(n.power));
  }
  parts.house.value.textContent = watts(s.house);

  $('demo').hidden = !s.demo;
  $('t-pv').textContent = watts(s.pvTotal);
  $('t-grid').textContent = watts(s.grid?.power);
  $('l-grid').textContent = !s.grid || Math.abs(s.grid.power) < IDLE_W ? 'Netz' : s.grid.power > 0 ? 'Netzbezug' : 'Einspeisung';
  $('t-aut').textContent = s.autarky === null ? '–' : `${nf(Math.round(s.autarky * 100), 0)} %`;
  warn(s.warnings);

  $('devices').replaceChildren(...s.devices.map((d) => {
    const li = document.createElement('li');
    const name = document.createElement('strong');
    name.textContent = d.name;
    const age = d.ageSeconds === null ? 'noch keine Daten' : `vor ${d.ageSeconds} s aktualisiert`;
    li.append(d.ok ? '✓ ' : '⚠ ', name, ` ${[age, d.note, d.error].filter(Boolean).join(' · ')}`);
    return li;
  }));
}

function warn(messages) {
  $('warnings').hidden = !messages.length;
  $('warnings').textContent = messages.map((m) => `⚠ ${m}`).join('\n');
}

async function tick() {
  try {
    const res = await fetch('/api/state', { signal: AbortSignal.timeout(5000) });
    if (!res.ok) throw new Error();
    render(await res.json());
    flow.style.opacity = $('tiles').style.opacity = 1;
  } catch {
    warn(['Keine Verbindung zum Stromfluss-Server, angezeigte Werte sind veraltet']);
    flow.style.opacity = $('tiles').style.opacity = 0.4;
  }
  setTimeout(tick, 2000);
}
tick();
