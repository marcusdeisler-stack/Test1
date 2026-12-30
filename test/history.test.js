import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.TZ = 'Europe/Berlin';
const { History, dayKey } = await import('../src/history.js');
const { fillDemo } = await import('../src/demo.js');

const state = (time, extra = {}) => ({
  time, pv: [{ id: 'senec', power: 3600 }], grid: { power: -600 }, batteries: [{ power: 1200, soc: 50 }],
  wallboxes: [], load: 1800, autarky: 1, ...extra,
});
const at = (text) => Date.parse(text);
const near = (a, b) => assert.ok(Math.abs(a - b) < 0.01, `${a} statt ${b}`);
function feed(h, from, seconds, extra) {
  for (let s = 0; s <= seconds; s += 10) h.record(state(from + s * 1000, extra));
}

test('Leistung wird über die Zeit zu Wh, Bilanz geht auf', () => {
  const h = new History(null);
  feed(h, at('2026-12-30T10:00:00+01:00'), 3600);
  const { totals, items } = h.query('day', '2026-12-30');
  near(totals.pv.senec, 3600);
  near(totals.export, 600);
  near(totals.charge, 1200);
  near(totals.load, 1800);
  near(totals.own, 1800);
  assert.equal(totals.import, 0);
  assert.equal(items.length, 13);
});

test('Lücken werden nicht hochgerechnet, fehlender Verbrauch nicht mitgezählt', () => {
  const h = new History(null);
  const t = at('2026-12-30T10:00:00+01:00');
  h.record(state(t));
  h.record(state(t + 3_600_000));
  assert.equal(h.query('day', '2026-12-30').totals.sec, 0);
  h.record(state(t + 3_610_000, { load: null, autarky: null }));
  const { totals } = h.query('day', '2026-12-30');
  near(totals.pv.senec, 10);
  assert.equal(totals.loadSec, 0);
});

test('Tageswechsel um Mitternacht Ortszeit; Neustart setzt fort', () => {
  const dir = mkdtempSync(join(tmpdir(), 'verlauf-'));
  const h = new History(dir);
  feed(h, at('2026-12-31T23:59:00+01:00'), 180);
  h.flush();
  assert.deepEqual(readdirSync(dir).sort(), ['2026-12-31.json', '2027-01-01.json']);

  writeFileSync(join(dir, '2026-12-01.json'), 'kaputt');
  const again = new History(dir);
  feed(again, at('2027-01-01T00:10:00+01:00'), 60);
  near(again.query('month', '2027-01').totals.pv.senec, 190);
  near(again.query('month', '2026-12').totals.pv.senec, 50);
  assert.deepEqual(again.query('all', '').items.map((i) => i.key), ['2026', '2027']);
  assert.equal(again.query('all', '').first, '2026-12-31');
  again.flush();
  near(new History(dir).query('day', '2027-01-01').totals.pv.senec, 190);
});

test('Ungültige Zeiträume werden abgelehnt', () => {
  const h = new History(null);
  for (const [r, d] of [['day', '../../config'], ['day', ''], ['month', '2026'], ['x', '']]) assert.equal(h.query(r, d), null);
  assert.deepEqual(h.query('day', '2020-01-01').items, []);
});

test('Demo-Verlauf ist schlüssig: Quellen = Verbraucher', () => {
  const h = new History(null);
  const now = at('2026-12-30T12:00:00+01:00');
  fillDemo([h], now, 40);
  assert.equal(h.query('day', dayKey(now)).today, '2026-12-30');
  const { totals: t } = h.query('all', '');
  const pv = Object.values(t.pv).reduce((a, b) => a + b, 0);
  assert.ok(Math.abs(pv + t.import + t.discharge - t.export - t.charge - t.load) < 1);
});
