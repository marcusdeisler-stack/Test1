/**
 * Läuft auf dem NAS: startet die App und hält sie aktuell.
 *
 *  - Fragt GitHub regelmäßig nach dem neuesten Stand des Branches.
 *  - Lädt ihn in einen eigenen Speicher (/releases), nie in den Ordner mit config.json.
 *  - Probiert ihn im Demo-Modus aus und wechselt erst dann. Stürzt er trotzdem ab,
 *    geht es zurück zur vorigen Version.
 *  - Startet die App neu, wenn config.json geändert wurde.
 */
import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

const env = process.env;
const DATA = env.DATA_DIR ?? '/data';
const RELEASES = env.RELEASES_DIR ?? '/releases';
const REPO = env.UPDATE_REPO;
const BRANCH = env.UPDATE_BRANCH;
const API = env.UPDATE_API ?? 'https://api.github.com';
const DOWNLOAD = env.UPDATE_DOWNLOAD ?? 'https://codeload.github.com';
const UPDATE_MS = Number(env.UPDATE_SECONDS ?? 300) * 1000;
const STABLE_MS = Number(env.STABLE_SECONDS ?? 30) * 1000;
const PORT = env.PORT ?? '8080';
const TEST_PORT = '18080';

const run = promisify(execFile);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (text) => console.log(`[update] ${text}`);
const short = (sha) => sha.slice(0, 7);
const dirOf = (sha) => (sha === 'paket' ? DATA : join(RELEASES, sha));

let current = 'paket'; // Version aus dem hochgeladenen Ordner
let previous = 'paket';
let bad = null; // fehlgeschlagene Version nicht erneut versuchen
let unproven = null; // frisch aktivierte Version, noch nicht lange genug gelaufen
let child = null;
let stopping = false;

function launch(sha, { port = PORT, demo = false } = {}) {
  const args = [join(dirOf(sha), 'src/server.js'), ...(demo ? ['--demo'] : [])];
  return spawn(process.execPath, args, {
    stdio: demo ? 'ignore' : 'inherit',
    env: { ...env, PORT: port, DATA_DIR: DATA, APP_VERSION: sha === 'paket' ? 'Paket' : short(sha) },
  });
}

async function stop(proc) {
  if (!proc || proc.exitCode !== null || proc.signalCode !== null) return;
  const gone = new Promise((r) => proc.once('exit', r));
  proc.kill('SIGTERM');
  await gone;
}

function startApp() {
  const proc = launch(current);
  const sha = current;
  child = proc;
  proc.once('exit', async () => {
    if (stopping || child !== proc) return; // gewollt beendet
    if (sha === unproven) {
      unproven = null;
      log(`Version ${short(sha)} ist abgestürzt, zurück zur vorigen`);
      bad = sha;
      await activate(previous);
      return;
    }
    await sleep(5000);
    if (!stopping && child === proc) startApp();
  });
}

async function activate(sha) {
  const old = child;
  child = null;
  await stop(old);
  current = sha;
  await writeFile(join(RELEASES, 'current'), sha);
  startApp();
}

/** Startet eine Version kurz mit Demo-Werten und prüft, ob sie antwortet. */
async function works(sha) {
  const proc = launch(sha, { port: TEST_PORT, demo: true });
  try {
    for (let i = 0; i < 20 && proc.exitCode === null; i += 1) {
      await sleep(500);
      try {
        const [page, state] = await Promise.all(
          ['/', '/api/state'].map((p) => fetch(`http://127.0.0.1:${TEST_PORT}${p}`)),
        );
        return page.ok && state.ok && Array.isArray((await state.json()).pv);
      } catch { /* startet noch */ }
    }
    return false;
  } finally {
    await stop(proc);
  }
}

async function get(url, headers = {}) {
  const res = await fetch(url, {
    headers: { 'user-agent': 'stromfluss-update', ...headers },
    signal: AbortSignal.timeout(60_000),
  });
  if (!res.ok) throw new Error(`GitHub antwortet mit HTTP ${res.status}`);
  return res;
}

async function download(sha) {
  const temp = join(RELEASES, 'tmp');
  await rm(temp, { recursive: true, force: true });
  await mkdir(temp, { recursive: true });
  const archive = join(temp, 'app.tar.gz');
  const res = await get(`${DOWNLOAD}/${REPO}/tar.gz/${sha}`);
  await writeFile(archive, Buffer.from(await res.arrayBuffer()));
  await run('tar', ['-xzf', archive, '-C', temp]);
  await rm(archive);
  const [folder] = await readdir(temp);
  await rm(dirOf(sha), { recursive: true, force: true });
  await rename(join(temp, folder), dirOf(sha));
  await rm(temp, { recursive: true, force: true });
}

async function update() {
  const res = await get(`${API}/repos/${REPO}/commits/${BRANCH}`, { accept: 'application/vnd.github.sha' });
  const sha = (await res.text()).trim();
  if (!/^[0-9a-f]{40}$/.test(sha)) throw new Error('unerwartete Antwort von GitHub');
  if (sha === current || sha === bad) return;

  log(`neue Version ${short(sha)} gefunden`);
  await download(sha);
  if (!(await works(sha))) {
    bad = sha;
    await rm(dirOf(sha), { recursive: true, force: true });
    log(`Version ${short(sha)} startet nicht, bisherige läuft weiter`);
    return;
  }
  previous = current;
  unproven = sha;
  setTimeout(() => { if (unproven === sha) unproven = null; }, STABLE_MS);
  await activate(sha);
  log(`Version ${short(sha)} ist aktiv`);
  for (const name of await readdir(RELEASES)) {
    if (/^[0-9a-f]{40}$/.test(name) && name !== current && name !== previous) {
      await rm(join(RELEASES, name), { recursive: true, force: true });
    }
  }
}

const configStamp = async () => {
  try {
    const s = await stat(join(DATA, 'config.json'));
    return `${s.mtimeMs}-${s.size}`;
  } catch {
    return 'keine';
  }
};

for (const signal of ['SIGTERM', 'SIGINT']) {
  process.on(signal, async () => {
    stopping = true;
    await stop(child);
    process.exit(0);
  });
}

await mkdir(RELEASES, { recursive: true });
try {
  const saved = (await readFile(join(RELEASES, 'current'), 'utf8')).trim();
  if (/^[0-9a-f]{40}$/.test(saved) && existsSync(join(dirOf(saved), 'src/server.js'))) current = previous = saved;
} catch { /* erster Start */ }
startApp();

let stamp = await configStamp();
let nextUpdate = 0;
while (!stopping) {
  if (REPO && BRANCH && Date.now() >= nextUpdate) {
    nextUpdate = Date.now() + UPDATE_MS;
    await update().catch((err) => log(`keine Aktualisierung möglich: ${err.message}`));
  }
  await sleep(5000);
  const now = await configStamp();
  if (now !== stamp) {
    stamp = now;
    log('config.json wurde geändert, App startet neu');
    await activate(current);
  }
}
