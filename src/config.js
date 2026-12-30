import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { drivers } from './devices/index.js';

// Untergrenzen; SENEC: kostenloses Abo erlaubt 45.000 Abfragen/Monat.
const MIN_INTERVAL = { shelly: 1, ecoflow: 10, senec: 60 };

/** Ordner mit den eigenen Dateien (config.json, garten.jpg); auf dem NAS getrennt vom Code. */
export const dataDir = process.env.DATA_DIR
  ? pathToFileURL(`${process.env.DATA_DIR}/`)
  : new URL('../', import.meta.url);

const defaults = JSON.parse(
  await readFile(new URL('../config.example.json', import.meta.url), 'utf8'),
);

export function normalize(input) {
  const devices = {};
  for (const id of Object.keys(drivers)) {
    const given = input.devices?.[id];
    if (!given || given.enabled === false) continue;
    const cfg = { ...defaults.devices[id], ...given };
    const problem = drivers[id].validate(cfg);
    if (problem) throw new Error(`config.json, ${id}: ${problem}`);
    cfg.intervalSeconds = Math.max(MIN_INTERVAL[id], Number(cfg.intervalSeconds) || 0);
    devices[id] = cfg;
  }
  if (!Object.keys(devices).length) throw new Error('config.json: kein Gerät aktiviert');
  return { port: input.port ?? defaults.port, timezone: input.timezone, devices };
}

/** Liefert null, wenn es noch keine config.json gibt. */
export async function loadConfig() {
  let text;
  try {
    text = await readFile(new URL('config.json', dataDir), 'utf8');
  } catch (err) {
    if (err.code === 'ENOENT') return null;
    throw err;
  }
  return normalize(JSON.parse(text));
}
