import { mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Speichert Energiemengen (Wh) in 5-Minuten-Abschnitten, eine JSON-Datei je Tag.
 * Ohne Ordner (dir = null) bleibt alles im Speicher, z. B. im Demo-Modus.
 */
const BUCKET_MS = 5 * 60_000;
const MAX_GAP_MS = 60_000; // längere Lücken nicht hochrechnen
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const SUMS = ['import', 'export', 'charge', 'discharge', 'wallbox', 'load', 'own', 'sec', 'loadSec'];

const pad = (n) => String(n).padStart(2, '0');
export function dayKey(ms) {
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

const empty = (extra) => ({ ...extra, pv: {}, ...Object.fromEntries(SUMS.map((k) => [k, 0])) });

function addTo(target, source) {
  for (const k of SUMS) target[k] += source[k] ?? 0;
  for (const [id, wh] of Object.entries(source.pv)) target.pv[id] = (target.pv[id] ?? 0) + wh;
  // slots: Anzahl der 5-Minuten-Abschnitte mit Werten je Anlage, zeigt lückenhafte Aufzeichnung
  target.slots ??= {};
  const slots = source.t === undefined ? source.slots ?? {} : Object.fromEntries(Object.keys(source.pv).map((id) => [id, 1]));
  for (const [id, n] of Object.entries(slots)) target.slots[id] = (target.slots[id] ?? 0) + n;
  return target;
}

const round = (value) => JSON.parse(JSON.stringify(value, (k, v) =>
  (typeof v === 'number' && k !== 't' ? Math.round(v * 1000) / 1000 : v)));

export class History {
  #dir;
  #totals = new Map(); // abgeschlossene Tage: Schlüssel -> Summen
  #memory = new Map(); // Abschnitte je Tag, nur ohne Ordner
  #today = { key: null, buckets: [] };
  #last = null;
  #dirty = false;

  constructor(dir) {
    this.#dir = dir;
    if (!dir) return;
    mkdirSync(dir, { recursive: true });
    for (const name of readdirSync(dir).sort()) {
      const key = name.replace(/\.json$/, '');
      if (!name.endsWith('.json') || !DAY.test(key)) continue;
      try {
        this.#totals.set(key, this.#sum(this.#read(key)));
      } catch (err) {
        console.error(`[verlauf] ${name} ist nicht lesbar: ${err.message}`);
      }
    }
  }

  #read(key) {
    if (!this.#dir) return this.#memory.get(key) ?? [];
    return JSON.parse(readFileSync(join(this.#dir, `${key}.json`), 'utf8')).buckets;
  }

  #sum(buckets) {
    return buckets.reduce(addTo, empty());
  }

  /** Einen Messstand aus combine() verbuchen; gerechnet wird mit der Zeit seit dem letzten. */
  record(state) {
    const now = state.time;
    const dt = this.#last === null ? 0 : now - this.#last;
    this.#last = now;
    const key = dayKey(now);
    if (key !== this.#today.key) this.#openDay(key);
    if (dt <= 0 || dt > MAX_GAP_MS) return;

    const t = Math.floor(now / BUCKET_MS) * BUCKET_MS;
    let bucket = this.#today.buckets.at(-1);
    if (bucket?.t !== t) {
      bucket = empty({ t, soc: null });
      this.#today.buckets.push(bucket);
    }
    const wh = (watts) => (watts * dt) / 3_600_000;
    bucket.sec += dt / 1000;
    for (const p of state.pv) bucket.pv[p.id] = (bucket.pv[p.id] ?? 0) + wh(p.power);
    if (state.grid) bucket[state.grid.power > 0 ? 'import' : 'export'] += wh(Math.abs(state.grid.power));
    for (const b of state.batteries) {
      bucket[b.power > 0 ? 'charge' : 'discharge'] += wh(Math.abs(b.power));
      if (b.soc !== null) bucket.soc = b.soc;
    }
    for (const w of state.wallboxes) bucket.wallbox += wh(w.power);
    // Verbrauch und Eigenanteil nur, wenn alle Quellen Werte liefern
    if (state.load !== null) {
      bucket.loadSec += dt / 1000;
      bucket.load += wh(state.load);
      bucket.own += wh(state.load * (state.autarky ?? 0));
    }
    this.#dirty = true;
  }

  #openDay(key) {
    this.flush();
    if (this.#today.key) {
      this.#totals.set(this.#today.key, this.#sum(this.#today.buckets));
      if (!this.#dir) this.#memory.set(this.#today.key, this.#today.buckets);
    }
    let buckets = [];
    if (this.#totals.has(key)) buckets = this.#read(key);
    this.#today = { key, buckets };
  }

  flush() {
    if (!this.#dir || !this.#dirty) return;
    const file = join(this.#dir, `${this.#today.key}.json`);
    writeFileSync(`${file}.tmp`, JSON.stringify(round({ buckets: this.#today.buckets })));
    renameSync(`${file}.tmp`, file);
    this.#dirty = false;
  }

  /**
   * range: "day" (5-Minuten-Werte), "month" (Tage), "year" (Monate), "all" (Jahre)
   * date:  "2026-12-30", "2026-12", "2026" bzw. leer
   */
  query(range, date) {
    const days = new Map(this.#totals);
    if (this.#today.key) days.set(this.#today.key, this.#sum(this.#today.buckets));
    const keys = [...days.keys()].sort();
    const first = keys[0] ?? null;

    let items;
    if (range === 'day') {
      if (!DAY.test(date)) return null;
      const buckets = date === this.#today.key ? this.#today.buckets : this.#totals.has(date) ? this.#read(date) : [];
      items = buckets.map((b) => ({ ...b }));
    } else {
      const shape = { month: /^\d{4}-\d{2}$/, year: /^\d{4}$/, all: /^$/ }[range];
      const length = { month: 10, year: 7, all: 4 }[range];
      if (!shape || !shape.test(date)) return null;
      const groups = new Map();
      for (const key of keys.filter((k) => k.startsWith(date))) {
        const id = key.slice(0, length);
        if (!groups.has(id)) groups.set(id, empty({ key: id }));
        addTo(groups.get(id), days.get(key));
      }
      items = [...groups.values()];
    }
    return round({ range, date, first, today: this.#today.key ?? dayKey(Date.now()), totals: this.#sum(items), items });
  }
}
