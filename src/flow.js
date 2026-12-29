/**
 * Fügt die Messwerte aller Geräte zu einem Stromfluss zusammen.
 *
 * Einheitliche Vorzeichen (Watt):
 *   pv      >= 0
 *   grid    > 0 Netzbezug,  < 0 Einspeisung
 *   battery > 0 lädt,       < 0 entlädt
 *   wallbox >= 0 (Verbraucher)
 *
 * Gesamtverbrauch = Summe PV - Summe Akkuladung + Netz
 * Haus            = Gesamtverbrauch - Wallbox (hängt hinter demselben Netzzähler)
 */
export function combine(devices, now = Date.now()) {
  const sources = devices.map((d) => ({
    ...d,
    fresh: d.value !== null && now - d.updatedAt <= d.maxAgeMs,
  }));
  const fresh = sources.filter((s) => s.fresh);
  const warnings = [];

  const pv = fresh.filter((s) => s.value.pv != null).map((s) => ({ id: s.id, name: s.name, power: s.value.pv }));
  const batteries = fresh
    .filter((s) => s.value.battery != null)
    .map((s) => ({ id: s.id, name: s.name, power: s.value.battery, soc: s.value.soc ?? null }));

  const wallboxes = fresh.flatMap((s) =>
    (s.value.wallboxes ?? []).map((w, i) => ({ id: `${s.id}-${i}`, name: s.name, ...w })));

  // Nur EIN Zähler darf das Netz liefern, sonst würde doppelt gezählt.
  // Der Shelly hat Vorrang, weil er lokal und sekundenaktuell misst.
  const meters = fresh.filter((s) => s.value.grid != null);
  const meter = meters.find((s) => s.id === 'shelly') ?? meters[0];
  const grid = meter ? { id: meter.id, name: meter.name, power: meter.value.grid } : null;

  const missing = sources.filter((s) => !s.fresh);
  // Fehlt nur der Shelly als Netzzähler, kann SENEC ihn ersetzen.
  const blocking = missing.filter((s) => !(s.gridOnly && grid));
  if (missing.length) warnings.push(`Keine aktuellen Werte von: ${missing.map((s) => s.name).join(', ')}`);
  if (!grid && !missing.length) warnings.push('Kein Gerät liefert den Netzwert');

  const pvTotal = pv.length ? pv.reduce((a, s) => a + s.power, 0) : null;
  const batteryTotal = batteries.reduce((a, s) => a + s.power, 0);

  const wallboxTotal = wallboxes.reduce((a, w) => a + w.power, 0);

  let load = null;
  let house = null;
  let autarky = null;
  if (grid && !blocking.length) {
    const raw = (pvTotal ?? 0) - batteryTotal + grid.power;
    if (raw - wallboxTotal < -100) warnings.push('Messwerte passen gerade nicht zusammen (verschieden alt oder Vorzeichen falsch)');
    load = Math.max(0, raw);
    house = Math.max(0, raw - wallboxTotal);
    if (load > 0) autarky = 1 - Math.min(Math.max(grid.power, 0), load) / load;
  }

  return {
    time: now,
    pv,
    batteries,
    grid,
    load,
    house,
    wallboxes,
    pvTotal,
    autarky,
    warnings,
    devices: sources.map((s) => ({
      id: s.id,
      name: s.name,
      ageSeconds: s.updatedAt ? Math.round((now - s.updatedAt) / 1000) : null,
      ok: s.fresh,
      error: s.error,
      note: s.value?.note ?? null,
    })),
  };
}
