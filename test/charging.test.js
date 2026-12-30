import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.TZ = 'Europe/Berlin';
const { Charging } = await import('../src/charging.js');
const { chargingPdf } = await import('../src/report.js');

const T = Date.parse('2026-12-30T10:00:00+01:00');
const MIN = 60_000;
/** Minuten von..bis mit Leistung füttern; box = null heißt: keine Daten. */
function feed(c, from, to, power, connected = true) {
  for (let t = T + from * MIN; t <= T + to * MIN; t += 10_000) {
    c.record({ time: t, wallboxes: power === null ? [] : [{ id: 'senec-0', power, connected }] });
  }
}

test('Ladevorgang: Beginn, Ende, Energie und Summe', () => {
  const c = new Charging(null);
  feed(c, 0, 9, 0, false);
  feed(c, 10, 70, 11000);
  feed(c, 71, 80, 0);
  assert.equal(c.query('month', '2026-12').items[0].active, true);
  feed(c, 81, 82, 0, false);
  feed(c, 200, 230, 4000);
  feed(c, 231, 232, 0, false);
  const r = c.query('month', '2026-12');
  assert.equal(r.items.length, 2);
  assert.equal(r.items[0].start, T + 10 * MIN);
  assert.equal(r.items[0].end, T + 70 * MIN);
  assert.equal(r.items[0].kwh, 11);
  assert.equal(r.items[0].active, false);
  assert.equal(r.items[1].kwh, 2);
  assert.equal(r.total, 13);
  assert.equal(c.query('month', '2026-11').total, 0);
  assert.equal(c.query('month', '../x'), null);
});

test('Kurze Pause trennt nicht, lange Pause schon', () => {
  const c = new Charging(null);
  feed(c, 0, 20, 4000);
  feed(c, 21, 40, 0);
  feed(c, 41, 60, 4000);
  assert.equal(c.query('all', '').items.length, 1);
  feed(c, 61, 95, 0);
  feed(c, 96, 110, 4000);
  assert.equal(c.query('all', '').items.length, 2);
});

test('Datenlücke wird nicht hochgerechnet, sondern gekennzeichnet', () => {
  const c = new Charging(null);
  feed(c, 0, 10, 6000);
  feed(c, 11, 25, null);
  feed(c, 26, 36, 6000);
  const [s] = c.query('all', '').items;
  assert.equal(s.incomplete, true);
  assert.equal(s.kwh, 2);
  const d = new Charging(null);
  feed(d, 0, 10, 6000);
  feed(d, 11, 60, null);
  assert.equal(d.query('all', '').items[0].active, false);
  assert.equal(d.query('all', '').items[0].incomplete, true);
});

test('Neustart setzt laufenden Vorgang fort; defekte Datei bleibt erhalten', () => {
  const dir = mkdtempSync(join(tmpdir(), 'wallbox-'));
  const a = new Charging(dir);
  feed(a, 0, 30, 6000);
  a.flush();
  const b = new Charging(dir);
  feed(b, 30.5, 60.5, 6000);
  feed(b, 61, 62, 0, false);
  b.flush();
  const r = new Charging(dir).query('all', '');
  assert.equal(r.items.length, 1);
  assert.ok(Math.abs(r.items[0].kwh - 6.05) < 0.011);
  writeFileSync(join(dir, 'wallbox.json'), '{kaputt');
  assert.equal(new Charging(dir).query('all', '').items.length, 0);
  assert.ok(readdirSync(dir).some((n) => n.includes('defekt')));
});

test('Virtueller Zähler läuft über alle Vorgänge, private zählen nicht zur Summe', () => {
  const dir = mkdtempSync(join(tmpdir(), 'zaehler-'));
  const c = new Charging(dir);
  for (const from of [0, 100, 200]) {
    feed(c, from, from + 60, 11000);
    feed(c, from + 61, from + 62, 0, false);
  }
  const ids = c.query('all', '').items.map((i) => i.id);
  assert.equal(c.query('all', '').items[0].meterStart, undefined);
  assert.equal(c.setMeter(525.3, ids[1]), true);
  assert.equal(c.setPrivate(ids[1], true), true);
  c.flush();
  const r = new Charging(dir).query('all', '');
  assert.deepEqual(r.items.map((i) => [i.meterStart, i.meterEnd]), [[514.3, 525.3], [525.3, 536.3], [536.3, 547.3]]);
  assert.equal(r.total, 22);
  assert.deepEqual(r.excluded, { count: 1, kwh: 11 });

  assert.equal(c.setMeter(1000), true); // ab jetzt
  feed(c, 300, 360, 11000);
  assert.equal(c.query('all', '').items[3].meterStart, 1000);
  for (const bad of [() => c.setMeter('5'), () => c.setMeter(-1), () => c.setMeter(1, 'x'), () => c.setPrivate('x', true), () => c.setPrivate(ids[0], 1)]) {
    assert.equal(bad(), false);
  }
  const pdf = chargingPdf(c.query('all', '')).toString('latin1');
  const has = (text) => pdf.includes(Buffer.from(text, 'latin1').toString('hex'));
  assert.ok(has('kein physischer Stromzähler'));
  assert.ok(has('1 privater Ladevorgang'));
  assert.ok(has('1.000,00 kWh'));
});

test('PDF: gültige Querverweise und Seitenzahl', () => {
  const items = Array.from({ length: 65 }, (_, i) => ({ start: T + i * 90 * MIN, end: T + i * 90 * MIN + 45 * MIN, kwh: 1.5 }));
  const pdf = chargingPdf({ range: 'month', date: '2026-12', items, total: 97.5, excluded: { count: 0, kwh: 0 } }).toString('latin1');
  assert.match(pdf, /^%PDF-1\.4/);
  assert.match(pdf, /\/Count 3 /);
  const xref = Number(pdf.match(/startxref\n(\d+)/)[1]);
  assert.equal(pdf.slice(xref, xref + 4), 'xref');
  [...pdf.slice(xref).matchAll(/(\d{10}) 00000 n/g)].forEach((m, i) => {
    assert.ok(pdf.startsWith(`${i + 1} 0 obj`, Number(m[1])));
  });
});
