const $ = (id) => document.getElementById(id);
const IDLE_W = 10;

// Koordinaten im Bild (1670 x 942). Jeder Weg läuft vom Gerät zum Hausverbrauch.
const PLACES = {
  shelly: { kind: 'pv', name: 'BKW Shelly', at: [168, 398], paths: ['M190 333 L560 345 Q602 348 603 392 L610 480'] },
  ecoflow: {
    kind: 'pv', name: 'BKW EcoFlow', at: [240, 672],
    paths: ['M391 668 V740 Q391 777 428 777 H620 Q655 777 655 742 V640', 'M225 793 L428 777'],
  },
  senec: { kind: 'pv', name: 'PV SENEC', at: [1205, 585], paths: ['M1120 575 L745 575'] },
  battery: { kind: 'battery', name: 'Speicher', at: [1130, 345], paths: ['M1060 405 H920 L735 380 Q700 377 700 412 V480'] },
  wallbox: { kind: 'load', name: 'Wallbox', at: [1450, 755], paths: ['M1380 765 H745 Q707 765 707 727 V630'] },
  grid: { kind: 'grid', name: 'Netz', at: [655, 102], paths: ['M655 130 V480'] },
};
const HOUSE = [660, 560];

const nf = (n, digits) => n.toLocaleString('de-DE', { minimumFractionDigits: digits, maximumFractionDigits: digits });
function watts(w) {
  if (w === null || w === undefined) return '–';
  const abs = Math.abs(w);
  return abs >= 1000 ? `${nf(abs / 1000, 2)} kW` : `${nf(Math.round(abs), 0)} W`;
}

function add(parent, tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  parent.append(node);
  return node;
}

function label(name, [x, y], className) {
  const box = add($('scene'), 'div', `label ${className}`);
  box.style.left = `${(x / 1670) * 100}%`;
  box.style.top = `${(y / 942) * 100}%`;
  add(box, 'span', '', name);
  return { box, value: add(box, 'b', '', '–') };
}

const parts = {};
for (const [id, place] of Object.entries(PLACES)) {
  const group = document.createElementNS('http://www.w3.org/2000/svg', 'g');
  group.setAttribute('class', `c-${place.kind} idle`);
  for (const layer of ['casing', 'base', 'dots']) {
    for (const d of place.paths) {
      const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      path.setAttribute('d', d);
      path.setAttribute('class', layer);
      group.append(path);
    }
  }
  $('lines').append(group);
  const part = { group, ...label(place.name, place.at, `c-${place.kind}`) };
  if (id === 'battery') part.bar = add(add(part.box, 'div', 'soc'), 'i');
  if (place.kind !== 'pv') part.sub = add(part.box, 'small', '', '');
  parts[id] = part;
}
const house = label('Hausverbrauch', HOUSE, 'house c-load');

const speed = (w) => (w < 200 ? '4s' : w < 1000 ? '2.6s' : w < 3000 ? '1.6s' : '1s');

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
  $('t-pv').textContent = watts(s.pvTotal);
  $('t-grid').textContent = watts(s.grid?.power);
  $('l-grid').textContent = !s.grid || Math.abs(s.grid.power) < IDLE_W ? 'Netz' : s.grid.power > 0 ? 'Netzbezug' : 'Einspeisung';
  $('t-aut').textContent = s.autarky === null ? '–' : `${nf(Math.round(s.autarky * 100), 0)} %`;
  warn(s.warnings);

  $('devices').replaceChildren(...s.devices.map((d) => {
    const li = document.createElement('li');
    const age = d.ageSeconds === null ? 'noch keine Daten' : `vor ${d.ageSeconds} s aktualisiert`;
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
