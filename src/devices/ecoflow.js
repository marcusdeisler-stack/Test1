import { createHmac, randomInt } from 'node:crypto';
import { getJson, num } from '../http.js';

/** EcoFlow-Signatur: sortierte Parameter + accessKey/nonce/timestamp, HMAC-SHA256. */
export function signHeaders(params, { accessKey, secretKey }, nonce, timestamp) {
  const query = Object.keys(params).sort().map((k) => `${k}=${params[k]}`);
  const text = [...query, `accessKey=${accessKey}`, `nonce=${nonce}`, `timestamp=${timestamp}`].join('&');
  const sign = createHmac('sha256', secretKey).update(text).digest('hex');
  return { accessKey, nonce: String(nonce), timestamp: String(timestamp), sign };
}

async function call(cfg, path, params = {}) {
  const url = new URL(path, cfg.baseUrl);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  const body = await getJson(url, {
    headers: signHeaders(params, cfg, randomInt(100_000, 1_000_000), Date.now()),
  });
  if (String(body.code) !== '0') {
    throw new Error(`EcoFlow meldet: ${body.message ?? 'Fehler'} (Code ${body.code})`);
  }
  return body.data;
}

export async function fetchRaw(cfg) {
  const devices = await call(cfg, '/iot-open/sign/device/list');
  const device = Array.isArray(devices) ? devices.find((d) => d.sn === cfg.serial) : undefined;
  if (!device) throw new Error('Seriennummer ist mit diesem Entwicklerkonto nicht verknüpft');
  // Offline (z. B. nachts) würde quota/all nur veraltete Werte liefern.
  if (num(device.online) === 0) return { online: false };
  const quota = await call(cfg, '/iot-open/sign/device/quota/all', { sn: cfg.serial });
  return { online: true, quota };
}

export function parse({ online, quota }, cfg = {}) {
  if (!online) return { pv: 0, note: 'offline, PV mit 0 W gerechnet' };
  const q = quota ?? {};

  let pv = num(q.powGetPvSum);
  if (pv === null) {
    const strings = [q.powGetPv, q.powGetPv2, q.powGetPv3, q.powGetPv4].map(num).filter((v) => v !== null);
    if (strings.length) pv = strings.reduce((a, b) => a + b, 0);
  }
  if (pv === null) throw new Error('keine PV-Werte in der Antwort, "npm run check" zeigt die Rohdaten');

  const result = { pv: Math.max(0, pv) };
  // Modelle ohne Akku können trotzdem Akkufelder mit 0 melden, daher per Einstellung.
  // positiv = lädt, negativ = entlädt.
  if (cfg.hasBattery) {
    result.battery = num(q.powGetBpCms);
    result.soc = num(q.cmsBattSoc);
    if (result.battery === null) throw new Error('Akkuwert fehlt in der Antwort, "npm run check" zeigt die Rohdaten');
  }
  return result;
}

export function validate(cfg) {
  const missing = ['accessKey', 'secretKey', 'serial'].filter((k) => !cfg[k]);
  return missing.length ? `${missing.join(', ')} fehlt` : null;
}
