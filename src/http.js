/** GET mit Zeitlimit, liefert JSON oder wirft einen verständlichen Fehler. */
export async function getJson(url, { headers, timeoutMs = 10_000 } = {}) {
  let res;
  try {
    res = await fetch(url, { headers, signal: AbortSignal.timeout(timeoutMs) });
  } catch (err) {
    if (err.name === 'TimeoutError') throw new Error('Zeitüberschreitung');
    throw new Error(`nicht erreichbar (${err.cause?.code ?? err.message})`);
  }
  if (res.status === 401 || res.status === 403) {
    throw new Error(`Zugriff verweigert (HTTP ${res.status}), Zugangsdaten prüfen`);
  }
  if (res.status === 429) throw new Error('Abfragelimit erreicht (HTTP 429)');
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  try {
    return await res.json();
  } catch {
    throw new Error('Antwort ist kein gültiges JSON');
  }
}

/** Endliche Zahl oder null. Zahlen als Text ("12.5") werden akzeptiert. */
export function num(value) {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}
