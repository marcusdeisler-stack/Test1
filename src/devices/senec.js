import { getJson, num } from '../http.js';

// SENEC.Connect: offizielle, nur lesende Cloud-API (der P4 hat keine lokale Schnittstelle).
const URL_ =
  'https://apim-eds-gwc-prod.azure-api.net/senec-connect/v1/systems/device-data/general?include=battery,meter';

/** Feld unabhängig von Schreibweise finden: grid_power == gridPower. */
function pick(obj, ...names) {
  const norm = (s) => s.toLowerCase().replaceAll('_', '');
  const block = Array.isArray(obj) ? obj[0] : obj;
  for (const name of names) {
    const key = Object.keys(block ?? {}).find((k) => norm(k) === norm(name));
    if (key !== undefined && block[key] !== null) return block[key];
  }
  return undefined;
}

export function fetchRaw(cfg) {
  return getJson(URL_, {
    headers: { 'Ocp-Apim-Subscription-Key': cfg.subscriptionKey },
    timeoutMs: 20_000,
  });
}

export function parse(raw, cfg) {
  const system = Array.isArray(raw) ? raw[cfg.systemIndex ?? 0] : raw;
  const battery = pick(system, 'battery');
  const meter = pick(system, 'meter');
  const result = {
    pv: num(pick(meter, 'production')),
    grid: num(pick(meter, 'gridPower')), // positiv = Bezug
    battery: num(pick(battery, 'power')), // positiv = lädt
    soc: num(pick(battery, 'soc', 'stateOfCharge', 'stateOfChargePercent', 'chargeLevel')),
  };
  if (result.pv === null || result.battery === null) {
    throw new Error('PV- oder Akkuwert fehlt in der Antwort, "npm run check" zeigt die Rohdaten');
  }
  result.pv = Math.max(0, result.pv);
  return result;
}

export function validate(cfg) {
  return cfg.subscriptionKey ? null : 'subscriptionKey fehlt';
}
