/** Erfundene Werte: ein kompletter Tag läuft in 4 Minuten durch. */
export function demoDevices(now = Date.now(), start = 0) {
  const hour = (10 + (((now - start) / 1000) % 240) / 10) % 24;
  const sun = Math.max(0, Math.sin(((hour - 6) / 12) * Math.PI));
  const wobble = (s) => Math.sin(now / s);
  const load = 420 + 180 * wobble(9000) + (hour > 17 && hour < 21 ? 1600 : 0);
  const wallbox = hour > 11 && hour < 15 ? 3700 : 0;
  const pvE = 760 * sun;
  const pvM = 780 * Math.max(0, Math.sin(((hour - 7) / 12) * Math.PI)); // zwei Module, eher Westen
  const pvS = 6200 * sun * (0.92 + 0.08 * wobble(7000));
  const rest = pvE + pvM + pvS - load - wallbox;
  const battery = sun > 0 ? Math.min(2500, Math.max(-2500, rest)) : Math.max(-900, rest);
  const soc = hour >= 6 && hour < 18 ? 15 + 80 * ((hour - 6) / 12) : 95 - 80 * (((hour + 6) % 24) / 12);
  const base = { updatedAt: now, maxAgeMs: 15_000, error: null };
  return [
    { ...base, id: 'shelly', name: 'Shelly', value: { pv: pvM } },
    { ...base, id: 'ecoflow', name: 'EcoFlow', value: { pv: pvE } },
    { ...base, id: 'senec', name: 'SENEC', value: { pv: pvS, battery, soc, grid: battery - rest, wallboxes: [{ power: wallbox, connected: hour > 10.5 && hour < 16 }] } },
  ];
}
