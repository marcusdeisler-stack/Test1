import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const IDS = ['shelly', 'ecoflow', 'senec'];
const MAX_KWP = 100; // fängt Eingaben in Wp statt kWp ab

/** Modulleistung (kWp) je PV-Anlage, in der App eingetragen. */
export class Plants {
  #file;
  #kwp = {};

  constructor(dir, initial = {}) {
    this.#file = dir ? join(dir, 'anlagen.json') : null;
    this.#kwp = { ...initial };
    if (!dir) return;
    mkdirSync(dir, { recursive: true });
    try {
      const saved = JSON.parse(readFileSync(this.#file, 'utf8'));
      for (const id of IDS) if (this.#valid(saved?.[id])) this.#kwp[id] = saved[id];
    } catch (err) {
      if (err.code !== 'ENOENT') console.error(`[anlagen] nicht lesbar: ${err.message}`);
    }
  }

  #valid(kwp) {
    return typeof kwp === 'number' && kwp > 0 && kwp <= MAX_KWP;
  }

  get kwp() {
    return { ...this.#kwp };
  }

  /** Alle Werte auf einmal setzen; null löscht einen Wert. false bei ungültiger Angabe. */
  set(values) {
    if (!values || typeof values !== 'object') return false;
    const entries = Object.entries(values);
    if (!entries.length || !entries.every(([id, v]) => IDS.includes(id) && (v === null || this.#valid(v)))) return false;
    for (const [id, v] of entries) {
      if (v === null) delete this.#kwp[id];
      else this.#kwp[id] = v;
    }
    return true;
  }

  flush() {
    if (!this.#file) return;
    writeFileSync(`${this.#file}.tmp`, JSON.stringify(this.#kwp));
    renameSync(`${this.#file}.tmp`, this.#file);
  }
}
