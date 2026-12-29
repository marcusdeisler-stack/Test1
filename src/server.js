import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { dataDir, loadConfig } from './config.js';
import { combine } from './flow.js';
import { startPolling } from './poller.js';
import { demoDevices } from './demo.js';

const FILES = {
  '/kreise': ['index.html', 'text/html; charset=utf-8'],
  '/': ['haus.html', 'text/html; charset=utf-8'],
  '/haus.js': ['haus.js', 'text/javascript; charset=utf-8'],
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
const port = Number(process.env.PORT) || config?.port || 8080;

createServer(async (req, res) => {
  const path = req.url.split('?')[0];
  if (path === '/api/state') {
    const body = { demo, version: process.env.APP_VERSION ?? null, ...combine(demo ? demoDevices(Date.now(), startedAt) : states) };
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
