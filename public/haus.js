const $ = (id) => document.getElementById(id);
const SVG = 'http://www.w3.org/2000/svg';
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

const nf = (n, digits) => n.toLocaleString('de-DE', { minimumFractionDigits: digits, maximumFractionDigits: digits });
function watts(w) {
  if (w === null || w === undefined) return '–';
  const abs = Math.abs(w);
  return abs >= 1000 ? `${nf(abs / 1000, 2)} kW` : `${nf(Math.round(abs), 0)} W`;
}

function add(parent, tag, className = '', text = '') {
  const node = document.createElement(tag);
  if (className) node.className = className;
  node.textContent = text;
  parent.append(node);
  return node;
}

function addSvg(parent, tag, attrs) {
  const node = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  parent.append(node);
  return node;
}

function card(name, icon, [x, y], className) {
  const box = add($('scene'), 'div', `card ${className}`);
  box.style.left = `${(x / 1670) * 100}%`;
  box.style.top = `${(y / 942) * 100}%`;
  addSvg(box, 'svg', {
    viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': 1.7,
    'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true',
  }).innerHTML = ICONS[icon];
  const body = add(box, 'div');
  add(body, 'span', '', name);
  return { box, body, value: add(body, 'b', '', '–') };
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
  const { group, value, sub: subNode } = parts[id];
  const power = Math.abs(toHouse ?? 0);
  value.textContent = watts(toHouse);
  if (subNode) subNode.textContent = sub;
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

  $('demo').hidden = !s.demo;
  $('clock').textContent = new Date(s.time).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
  $('t-pv').textContent = watts(s.pvTotal);
  $('t-load').textContent = watts(s.load);
  $('t-grid').textContent = watts(s.grid?.power);
  $('l-grid').textContent = !s.grid || Math.abs(s.grid.power) < IDLE_W ? 'Netz' : s.grid.power > 0 ? 'Netzbezug' : 'Einspeisung';
  $('t-aut').textContent = s.autarky === null ? '–' : `${nf(Math.round(s.autarky * 100), 0)} %`;
  $('version').textContent = s.version ? `Version ${s.version}` : '';
  warn(s.warnings);

  $('devices').replaceChildren(...s.devices.map((d) => {
    const li = document.createElement('li');
    const age = d.ageSeconds === null ? 'noch keine Daten' : `vor ${d.ageSeconds} s`;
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

async function tick() {
  try {
    render(await loadState());
    $('scene').style.opacity = $('tiles').style.opacity = 1;
  } catch {
    warn(['Keine Verbindung zum Stromfluss-Server, angezeigte Werte sind veraltet']);
    $('scene').style.opacity = $('tiles').style.opacity = 0.4;
  }
  setTimeout(tick, 2000);
}
tick();
