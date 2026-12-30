import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { dayKey } from './history.js';

/**
 * Erkennt Ladevorgänge an der Leistung der Wallbox.
 *  Beginn: Leistung über der Schwelle.
 *  Ende:   letzter Zeitpunkt mit Leistung, sobald das Auto abgesteckt ist oder
 *          30 Minuten nichts geladen wurde (kurze Pausen bei Wolken trennen nicht).
 */
const MIN_W = 100;
const PAUSE_MS = 30 * 60_000;
const MAX_STEP_MS = 60_000; // längere Lücken nicht hochrechnen
const GAP_MS = 5 * 60_000; // ab hier gilt der Vorgang als lückenhaft
const MIN_WH = 50; // kürzeste Impulse sind keine Ladung

const round2 = (n) => Math.round(n * 100) / 100;
const RANGES = { day: /^\d{4}-\d{2}-\d{2}$/, month: /^\d{4}-\d{2}$/, year: /^\d{4}$/, all: /^$/ };

export class Charging {
  #file;
  #data = { since: null, sessions: [], active: {}, seen: {}, meter: null };
  #dirty = false;

  constructor(dir) {
    this.#file = dir ? join(dir, 'wallbox.json') : null;
    if (!dir) return;
    mkdirSync(dir, { recursive: true });
    let text;
    try {
      text = readFileSync(this.#file, 'utf8');
    } catch (err) {
      if (err.code === 'ENOENT') return;
      throw err;
    }
    try {
      this.#data = { ...this.#data, ...JSON.parse(text) };
    } catch (err) {
      // nicht überschreiben, sondern zur Seite legen
      renameSync(this.#file, `${this.#file}.defekt-${Date.now()}`);
      console.error(`[wallbox] Aufzeichnung war nicht lesbar: ${err.message}`);
    }
  }

  record(state) {
    const now = state.time;
    const d = this.#data;
    for (const box of state.wallboxes) {
      d.since ??= now;
      const last = d.seen[box.id] ?? null;
      d.seen[box.id] = now;
      const charging = box.power >= MIN_W;
      const gap = last !== null && now - last > GAP_MS;
      let s = d.active[box.id];

      if (s && (box.connected === false || now - s.end > PAUSE_MS)) {
        if (gap) s.incomplete = true;
        this.#close(box.id);
        s = undefined;
      }
      if (!charging) continue;
      if (!s) {
        s = { box: box.id, start: now, end: now, wh: 0, incomplete: gap };
        d.active[box.id] = s;
      } else {
        if (gap) s.incomplete = true;
        const dt = now - last;
        if (dt > 0 && dt <= MAX_STEP_MS) s.wh += (box.power * dt) / 3_600_000;
        s.end = now;
      }
      this.#dirty = true;
    }
    // Ohne Daten der Wallbox trotzdem irgendwann abschließen
    for (const [id, s] of Object.entries(d.active)) {
      if (now - s.end <= PAUSE_MS) continue;
      if (now - d.seen[id] > GAP_MS) s.incomplete = true;
      this.#close(id);
    }
  }

  #close(id) {
    const s = this.#data.active[id];
    delete this.#data.active[id];
    if (s.wh >= MIN_WH) this.#data.sessions.push(s);
    this.#dirty = true;
  }

  flush() {
    if (!this.#file || !this.#dirty) return;
    writeFileSync(`${this.#file}.tmp`, JSON.stringify(this.#data));
    renameSync(`${this.#file}.tmp`, this.#file);
    this.#dirty = false;
  }

  /** Alle Ladevorgänge in zeitlicher Folge, mit Stand des virtuellen Zählers. */
  #all() {
    const { sessions, active, meter } = this.#data;
    let sum = 0;
    const items = [...sessions, ...Object.values(active).map((s) => ({ ...s, active: true }))]
      .sort((a, b) => a.start - b.start)
      .map((s) => {
        const kwh = Math.round(s.wh / 10) / 100;
        const before = sum;
        sum += kwh;
        return {
          id: `${s.box}/${s.start}`, start: s.start, end: s.end, kwh, before, private: Boolean(s.private),
          active: Boolean(s.active), incomplete: Boolean(s.incomplete),
        };
      });
    if (meter) {
      // Bezugspunkt ist der Beginn eines Ladevorgangs oder die damals geladene Summe
      const anchor = items.find((i) => i.id === meter.id)?.before ?? meter.sum;
      for (const i of items) {
        i.meterStart = round2(meter.kwh + i.before - anchor);
        i.meterEnd = round2(i.meterStart + i.kwh);
      }
    }
    return { items, sum };
  }

  /** Stand des virtuellen Zählers festlegen: zu Beginn eines Ladevorgangs (id) oder jetzt (null). */
  setMeter(kwh, id = null) {
    if (typeof kwh !== 'number' || !Number.isFinite(kwh) || kwh < 0 || kwh > 1e7) return false;
    const { items, sum } = this.#all();
    const item = items.find((i) => i.id === id);
    if (id !== null && !item) return false;
    this.#data.meter = { kwh, id, sum: item ? item.before : sum };
    this.#dirty = true;
    return true;
  }

  /** Private Ladevorgänge zählen nicht in Summe und Bericht. */
  setPrivate(id, value) {
    if (typeof value !== 'boolean') return false;
    const session = [...this.#data.sessions, ...Object.values(this.#data.active)].find((s) => `${s.box}/${s.start}` === id);
    if (!session) return false;
    session.private = value;
    this.#dirty = true;
    return true;
  }

  /** Ladevorgänge, deren Beginn im Zeitraum liegt. Die Summe addiert die gerundeten Zeilen. */
  query(range, date, now = Date.now()) {
    if (!RANGES[range]?.test(date)) return null;
    const { since, meter } = this.#data;
    const items = this.#all().items
      .filter((s) => dayKey(s.start).startsWith(date))
      .map(({ before, ...item }) => item);
    const add = (list) => round2(list.reduce((sum, i) => sum + i.kwh, 0));
    const excluded = items.filter((i) => i.private);
    return {
      range, date, first: since === null ? null : dayKey(since), today: dayKey(now), items, meter: Boolean(meter),
      total: add(items.filter((i) => !i.private)), excluded: { count: excluded.length, kwh: add(excluded) },
    };
  }
}
