import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dataDir, loadConfig } from './config.js';
import { combine } from './flow.js';
import { startPolling } from './poller.js';
import { demoDevices, fillDemo } from './demo.js';
import { History } from './history.js';
import { Charging } from './charging.js';
import { chargingPdf } from './report.js';
import { Plants } from './plants.js';

const FILES = {
  '/kreise': ['index.html', 'text/html; charset=utf-8'],
  '/': ['haus.html', 'text/html; charset=utf-8'],
  '/haus.js': ['haus.js', 'text/javascript; charset=utf-8'],
  '/format.js': ['format.js', 'text/javascript; charset=utf-8'],
  '/verlauf.js': ['verlauf.js', 'text/javascript; charset=utf-8'],
  '/haus.css': ['haus.css', 'text/css; charset=utf-8'],
  '/garten.jpg': ['garten.jpg', 'image/jpeg'], // eigenes Bild, nicht im Repository
  '/app.js': ['app.js', 'text/javascript; charset=utf-8'],
  '/style.css': ['style.css', 'text/css; charset=utf-8'],
  '/manifest.webmanifest': ['manifest.webmanifest', 'application/manifest+json'],
  '/icon.svg': ['icon.svg', 'image/svg+xml'],
};

let config = null;
try {
  config = process.argv.includes('--demo') ? null : await loadConfig();
} catch (err) {
  console.error(err.message);
  process.exit(1);
}
const demo = config === null;
const startedAt = Date.now();
const states = demo ? null : startPolling(config);

// Tagesgrenzen richten sich nach der Ortszeit; Container laufen sonst in UTC.
process.env.TZ = config?.timezone ?? 'Europe/Berlin';
// Auf dem NAS ist nur /releases beschreibbar, sonst liegt der Verlauf neben config.json.
const historyDir = process.env.HISTORY_DIR
  ?? (process.env.DATA_DIR ? `${process.env.RELEASES_DIR ?? '/releases'}/history` : fileURLToPath(new URL('history', dataDir)));
const history = new History(demo ? null : historyDir);
const charging = new Charging(demo ? null : historyDir);
const plants = new Plants(demo ? null : historyDir, demo ? { shelly: 0.86, ecoflow: 0.9, senec: 9.8 } : {});
if (demo) {
  fillDemo([history, charging], Date.now());
} else {
  setInterval(() => {
    const state = combine(states);
    history.record(state);
    charging.record(state);
  }, 10_000);
  const save = () => {
    try {
      history.flush();
      charging.flush();
    } catch (err) {
      console.error(`[verlauf] Speichern fehlgeschlagen: ${err.message}`);
    }
  };
  setInterval(save, 60_000);
  for (const signal of ['SIGTERM', 'SIGINT']) {
    process.on(signal, () => {
      save();
      process.exit(0);
    });
  }
}
/** Kleine JSON-Anfrage lesen. Der Inhaltstyp verhindert Zugriffe fremder Webseiten. */
async function readJson(req) {
  if (req.headers['content-type'] !== 'application/json') throw new Error('Inhaltstyp');
  let text = '';
  for await (const chunk of req) {
    text += chunk;
    if (text.length > 2000) throw new Error('zu groß');
  }
  return JSON.parse(text);
}

const port = Number(process.env.PORT) || config?.port || 8080;

createServer(async (req, res) => {
  const { pathname: path, searchParams } = new URL(req.url, 'http://localhost');
  if (path === '/api/state') {
    const body = { demo, version: process.env.APP_VERSION ?? null, ...combine(demo ? demoDevices(Date.now(), startedAt) : states) };
    res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
    return res.end(JSON.stringify(body));
  }
  if (path === '/api/history') {
    let body = null;
    try {
      body = history.query(searchParams.get('range') ?? '', searchParams.get('date') ?? '');
    } catch (err) {
      console.error(`[verlauf] ${err.message}`);
      return res.writeHead(500).end('Verlauf nicht lesbar');
    }
    if (!body) return res.writeHead(400).end('Ungültiger Zeitraum');
    res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
    return res.end(JSON.stringify({ ...body, kwp: plants.kwp }));
  }
  if (req.method === 'POST') {
    let ok = false;
    try {
      const body = await readJson(req);
      if (path === '/api/charging/private') ok = charging.setPrivate(body.id, body.private);
      if (path === '/api/charging/meter') ok = charging.setMeter(body.kwh, body.id ?? null);
      if (path === '/api/plants') ok = plants.set(body);
    } catch {
      return res.writeHead(400).end('Ungültige Anfrage');
    }
    if (!ok) return res.writeHead(400).end('Ungültige Angabe');
    try {
      if (path === '/api/plants') plants.flush();
      else charging.flush();
    } catch (err) {
      console.error(`[server] Speichern fehlgeschlagen: ${err.message}`);
      return res.writeHead(500).end('Speichern fehlgeschlagen');
    }
    return res.writeHead(204).end();
  }
  if (path === '/api/charging' || path === '/api/charging.pdf') {
    const date = searchParams.get('date') ?? '';
    const report = charging.query(searchParams.get('range') ?? '', date);
    if (!report) return res.writeHead(400).end('Ungültiger Zeitraum');
    if (path === '/api/charging') {
      res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
      return res.end(JSON.stringify(report));
    }
    res.writeHead(200, {
      'content-type': 'application/pdf',
      'content-disposition': `attachment; filename="Ladebericht-Wallbox-${date || 'gesamt'}.pdf"`,
      'cache-control': 'no-store',
    });
    return res.end(chargingPdf(report));
  }
  const file = FILES[path];
  if (!file) return res.writeHead(404).end('Nicht gefunden');
  const base = path === '/garten.jpg' ? new URL('public/', dataDir) : new URL('../public/', import.meta.url);
  let content;
  try {
    content = await readFile(new URL(file[0], base));
  } catch {
    return res.writeHead(404).end('Nicht gefunden');
  }
  res.writeHead(200, { 'content-type': file[1], 'cache-control': 'no-cache' });
  res.end(content);
}).listen(port, () => {
  console.log(`Stromfluss läuft auf http://localhost:${port}${demo ? '  (DEMO, keine echten Werte)' : ''}`);
});
