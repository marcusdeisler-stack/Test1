import { getJson, num } from '../http.js';

/**
 * Leistung aus der Statusantwort lesen. Unterstützt:
 *  - Gen2+ dreiphasig (Pro 3EM, 3EM Gen3):  "em:0".total_act_power
 *  - Gen2+ einphasig / Zwischenstecker:     "em1:N", "pm1:N", "switch:N"
 *  - Gen1 (3EM / EM / Plug S / 1PM):        total_power, emeters[] bzw. meters[]
 * `component` wählt einen bestimmten Kanal, z. B. "em1:1".
 */
export function parsePower(status, component) {
  const read = (c) => num(c?.total_act_power ?? c?.act_power ?? c?.apower);

  if (component) {
    const power = read(status[component]);
    if (power === null) throw new Error(`Kanal "${component}" liefert keine Leistung`);
    return power;
  }
  const three = read(status['em:0']);
  if (three !== null) return three;

  const channels = Object.keys(status).filter(
    (k) => /^(em1|pm1|switch):\d+$/.test(k) && read(status[k]) !== null,
  );
  if (channels.length === 1) return read(status[channels[0]]);
  if (channels.length > 1) {
    throw new Error(`mehrere Kanäle, bitte "component" setzen: ${channels.join(', ')}`);
  }

  const gen1 = num(status.total_power);
  if (gen1 !== null) return gen1;
  const meters = status.emeters?.length ? status.emeters : status.meters;
  if (meters?.length) return meters.reduce((sum, m) => sum + (num(m.power) ?? 0), 0);
  throw new Error('keine Leistungsmessung in der Antwort gefunden');
}

export async function fetchRaw(cfg) {
  try {
    return await getJson(`http://${cfg.host}/rpc/Shelly.GetStatus`, { timeoutMs: 5000 });
  } catch (err) {
    // Gen1-Geräte kennen /rpc nicht.
    if (err.message !== 'HTTP 404') throw err;
    return getJson(`http://${cfg.host}/status`, { timeoutMs: 5000 });
  }
}

export function parse(raw, cfg) {
  const power = parsePower(raw, cfg.component);
  // Reine Erzeugungsmessung: Das Vorzeichen hängt nur von der Einbaurichtung ab.
  if (cfg.role === 'pv') return { pv: Math.abs(power) };
  return { grid: cfg.invert ? -power : power };
}

export function validate(cfg) {
  if (!cfg.host) return 'host fehlt';
  if (!['grid', 'pv'].includes(cfg.role)) return 'role muss "grid" oder "pv" sein';
  return null;
}
