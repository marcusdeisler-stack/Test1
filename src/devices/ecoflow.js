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

const clean = (sn) => String(sn ?? '').trim().toUpperCase();
/** Seriennummer nur angedeutet, weil die Meldung auf der Seite erscheint. */
const mask = (sn) => `${sn.slice(0, 4)}…${sn.slice(-4)}`;

/**
 * Sucht den Wechselrichter in der Geräteliste. Ohne Seriennummer in der
 * config.json wird er selbst gefunden (STREAM beginnt mit BK, PowerStream mit HW51).
 */
export function findDevice(devices, serial) {
  const list = (Array.isArray(devices) ? devices : []).filter((d) => d?.sn);
  if (!list.length) {
    throw new Error('In diesem Entwicklerkonto sind keine Geräte. Ist es dasselbe Konto wie in der EcoFlow-App?');
  }
  const wanted = clean(serial);
  const names = list.map((d) => `${d.deviceName || d.productName || 'Gerät'} (${mask(clean(d.sn))})`).join(', ');
  if (wanted) {
    const device = list.find((d) => clean(d.sn) === wanted);
    if (!device) throw new Error(`Seriennummer nicht gefunden. In diesem Konto: ${names}`);
    return device;
  }
  const inverters = list.filter((d) => /^(BK|HW51)/.test(clean(d.sn)));
  if (inverters.length === 1) return inverters[0];
  throw new Error(`Bitte Seriennummer eintragen. In diesem Konto: ${names}`);
}

export async function fetchRaw(cfg) {
  const device = findDevice(await call(cfg, '/iot-open/sign/device/list'), cfg.serial);
  // Offline (z. B. nachts) würde quota/all nur veraltete Werte liefern.
  if (num(device.online) === 0) return { online: false };
  const ask = (sn) => call(cfg, '/iot-open/sign/device/quota/all', { sn });
  let quota = await ask(device.sn);
  if (clean(device.sn).startsWith('BK') && pvOf(quota) === null) {
    // STREAM: im Verbund stehen die Werte beim Hauptgerät
    const main = await call(cfg, '/iot-open/sign/device/system/main/sn', { sn: device.sn }).catch(() => null);
    if (main?.sn && main.sn !== device.sn) quota = { ...quota, ...await ask(main.sn) };
  }
  return { online: true, quota };
}

const sum = (values) => {
  const known = values.map(num).filter((v) => v !== null);
  return known.length ? known.reduce((a, b) => a + b, 0) : null;
};

/** PV-Leistung in Watt oder null. */
function pvOf(quota) {
  const q = quota ?? {};
  const tenths = sum([q['20_1.pv1InputWatts'], q['20_1.pv2InputWatts']]); // PowerStream: Zehntel Watt
  return num(q.powGetPvSum) ?? sum([q.powGetPv, q.powGetPv2, q.powGetPv3, q.powGetPv4])
    ?? (tenths === null ? null : tenths / 10);
}

/** Nur Zahlenfelder zu Leistung und PV, ohne Seriennummern. */
function describe(q) {
  const keys = Object.keys(q);
  if (!keys.length) return 'EcoFlow liefert für das Gerät keine Daten (leere Antwort)';
  const useful = keys.filter((k) => /pv|pow|watt/i.test(k) && num(q[k]) !== null).slice(0, 25);
  const shown = useful.length ? useful.map((k) => `${k}=${q[k]}`) : keys.filter((k) => !/sn/i.test(k)).slice(0, 25);
  return `keine PV-Werte in der Antwort. ${keys.length} Felder, darunter: ${shown.join(', ')}`;
}

export function parse({ online, quota }, cfg = {}) {
  if (!online) return { pv: 0, note: 'offline, PV mit 0 W gerechnet' };
  const q = quota ?? {};

  let pv = pvOf(q);
  let note;
  if (pv === null && !cfg.hasBattery && num(q.gridConnectionPower) !== null) {
    // Ohne Akku kommt alles Eingespeiste von den Modulen; das Vorzeichen ist je Modell verschieden
    pv = Math.abs(num(q.gridConnectionPower));
    note = 'aus Einspeiseleistung';
  }
  if (pv === null) throw new Error(describe(q));

  const result = { pv: Math.max(0, pv), ...(note && { note }) };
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
  const missing = ['accessKey', 'secretKey'].filter((k) => !cfg[k]);
  return missing.length ? `${missing.join(', ')} fehlt` : null;
}
