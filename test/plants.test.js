import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Plants } from '../src/plants.js';
import { History } from '../src/history.js';

test('Modulleistung: speichern, löschen, Ungültiges ablehnen', () => {
  const dir = mkdtempSync(join(tmpdir(), 'anlagen-'));
  const p = new Plants(dir);
  assert.equal(p.set({ shelly: 0.86, senec: 9.8, ecoflow: null }), true);
  p.flush();
  assert.deepEqual(new Plants(dir).kwp, { shelly: 0.86, senec: 9.8 });
  for (const bad of [null, {}, { shelly: 860 }, { shelly: 0 }, { shelly: '1' }, { fremd: 1 }, { shelly: 1, senec: -1 }]) {
    assert.equal(p.set(bad), false);
  }
  assert.deepEqual(p.kwp, { shelly: 0.86, senec: 9.8 });
  p.set({ senec: null });
  assert.deepEqual(p.kwp, { shelly: 0.86 });
});

test('Verlauf zählt je Anlage die Abschnitte mit Werten, auch nach Neustart', () => {
  const dir = mkdtempSync(join(tmpdir(), 'abschnitte-'));
  const h = new History(dir);
  const t = Date.parse('2026-12-30T10:00:00+01:00');
  for (let s = 0; s < 3600; s += 10) {
    const pv = [{ id: 'senec', power: 1000 }, ...(s >= 1800 ? [{ id: 'ecoflow', power: 100 }] : [])];
    h.record({ time: t + s * 1000, pv, grid: null, batteries: [], wallboxes: [], load: null, autarky: null });
  }
  h.flush();
  for (const x of [h, new History(dir)]) {
    for (const [range, date] of [['day', '2026-12-30'], ['month', '2026-12'], ['all', '']]) {
      assert.deepEqual(x.query(range, date).totals.slots, { senec: 12, ecoflow: 6 });
    }
  }
});
