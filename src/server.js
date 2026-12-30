import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dataDir, loadConfig } from './config.js';
import { combine } from './flow.js';
import { startPolling } from './poller.js';
import { demoDevices, fillDemo } from './demo.js';
import { History } from './history.js';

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
if (demo) {
  fillDemo(history, Date.now());
} else {
  setInterval(() => history.record(combine(states)), 10_000);
  const save = () => {
    try {
      history.flush();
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
    return res.end(JSON.stringify(body));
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
