import { combine } from './flow.js';

/** Erfundene Werte für eine Uhrzeit (0 bis 24). `weather` dämpft die Sonne. */
function demoAt(hour, now, weather = 1, carDay = true) {
  const sun = weather * Math.max(0, Math.sin(((hour - 6) / 12) * Math.PI));
  const wobble = (s) => Math.sin(now / s);
  const load = 420 + 180 * wobble(9000) + (hour > 17 && hour < 21 ? 1600 : 0);
  const wallbox = carDay && hour > 11 && hour < 15 ? 3700 : 0;
  const pvE = 760 * sun;
  const pvM = 780 * weather * Math.max(0, Math.sin(((hour - 7) / 12) * Math.PI)); // zwei Module, eher Westen
  const pvS = 6200 * sun * (0.92 + 0.08 * wobble(7000));
  const rest = pvE + pvM + pvS - load - wallbox;
  const battery = sun > 0 ? Math.min(2500, Math.max(-2500, rest)) : Math.max(-900, rest);
  const soc = hour >= 6 && hour < 18 ? 15 + 80 * ((hour - 6) / 12) : 95 - 80 * (((hour + 6) % 24) / 12);
  const base = { updatedAt: now, maxAgeMs: 15_000, error: null };
  return [
    { ...base, id: 'shelly', name: 'Shelly', value: { pv: pvM } },
    { ...base, id: 'ecoflow', name: 'EcoFlow', value: { pv: pvE } },
    { ...base, id: 'senec', name: 'SENEC', value: { pv: pvS, battery, soc, grid: battery - rest, wallboxes: [{ power: wallbox, connected: carDay && hour > 10.5 && hour < 16 }] } },
  ];
}

/** Live-Demo: ein kompletter Tag läuft in 4 Minuten durch. */
export function demoDevices(now = Date.now(), start = 0) {
  return demoAt((10 + (((now - start) / 1000) % 240) / 10) % 24, now);
}

/** Füllt einen Verlauf mit erfundenen Tagen bis jetzt. */
export function fillDemo(recorders, now, days = 120) {
  for (let t = now - days * 86_400_000; t <= now; t += 60_000) {
    const d = new Date(t);
    const day = Math.floor(t / 86_400_000);
    const weather = 0.25 + 0.75 * Math.abs(Math.sin(day * 1.7));
    const state = combine(demoAt(d.getHours() + d.getMinutes() / 60, t, weather, day % 3 === 0), t);
    for (const recorder of recorders) recorder.record(state);
  }
}
