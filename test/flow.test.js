import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { combine } from '../src/flow.js';
import { normalize } from '../src/config.js';
import { demoDevices } from '../src/demo.js';
import * as shelly from '../src/devices/shelly.js';
import * as ecoflow from '../src/devices/ecoflow.js';
import * as senec from '../src/devices/senec.js';

const NOW = 1_000_000;
const dev = (id, value, extra = {}) => ({
  id, name: id, value, updatedAt: NOW, maxAgeMs: 15_000, error: null, gridOnly: id === 'shelly', ...extra,
});

test('Überschuss: PV lädt Akku und speist ein', () => {
  const s = combine([
    dev('shelly', { grid: -1500 }), dev('ecoflow', { pv: 600 }),
    dev('senec', { pv: 4000, battery: 2500, soc: 60, grid: -1400 }),
  ], NOW);
  assert.equal(s.load, 600);
  assert.equal(s.pvTotal, 4600);
  assert.equal(s.grid.id, 'shelly');
  assert.equal(s.autarky, 1);
});

test('Drei Erzeuger, SENEC liefert Netz und Akku', () => {
  const s = combine([
    dev('shelly', { pv: 700 }, { gridOnly: false }), dev('ecoflow', { pv: 600 }),
    dev('senec', { pv: 4000, battery: 2500, soc: 60, grid: -1800 }),
  ], NOW);
  assert.equal(s.pv.length, 3);
  assert.equal(s.pvTotal, 5300);
  assert.equal(s.load, 1000);
  assert.equal(s.grid.id, 'senec');
});

test('BKW werden zurückgerechnet: Verbrauch bleibt in allen Lagen 1000 W', () => {
  const cases = [
    { bkw1: 600, bkw2: 700, pv: 4000, battery: 2500, grid: -1800 }, // Sonne, Akku lädt
    { bkw1: 600, bkw2: 700, pv: 4000, battery: 0, grid: -4300 }, // Sonne, Akku voll
    { bkw1: 0, bkw2: 0, pv: 0, battery: -800, grid: 200 }, // abends
  ];
  for (const c of cases) {
    const s = combine([
      dev('shelly', { pv: c.bkw1 }, { gridOnly: false }), dev('ecoflow', { pv: c.bkw2 }),
      dev('senec', { pv: c.pv, battery: c.battery, soc: 50, grid: c.grid }),
    ], NOW);
    assert.equal(s.load, 1000);
  }
});

test('Nacht: Akku und Netz versorgen das Haus', () => {
  const s = combine([dev('shelly', { grid: 250 }), dev('senec', { pv: 0, battery: -750 })], NOW);
  assert.equal(s.load, 1000);
  assert.equal(s.autarky, 0.75);
});

test('Shelly veraltet: SENEC ersetzt den Netzwert', () => {
  const s = combine([
    dev('shelly', { grid: 9999 }, { updatedAt: 0 }), dev('senec', { pv: 0, battery: 0, grid: 300 }),
  ], NOW);
  assert.equal(s.grid.id, 'senec');
  assert.equal(s.load, 300);
  assert.equal(s.warnings.length, 1);
});

test('fehlende PV-Quelle: kein falscher Hausverbrauch', () => {
  const s = combine([dev('shelly', { grid: 100 }), dev('ecoflow', null, { updatedAt: null })], NOW);
  assert.equal(s.load, null);
  assert.equal(s.autarky, null);
});

test('Demo-Werte ergeben eine schlüssige Bilanz', () => {
  for (let t = 0; t < 240_000; t += 1000) {
    const s = combine(demoDevices(t), t);
    assert.ok(s.house >= 200, `house ${s.house}`);
    assert.ok(s.batteries[0].soc >= 0 && s.batteries[0].soc <= 100);
  }
});

test('Shelly: Generationen, Rolle und Vorzeichen', () => {
  assert.deepEqual(shelly.parse({ 'em:0': { total_act_power: 101.5 } }, { role: 'grid' }), { grid: 101.5 });
  assert.deepEqual(shelly.parse({ total_power: -20 }, { role: 'grid' }), { grid: -20 });
  assert.deepEqual(shelly.parse({ 'em:0': { total_act_power: -800 } }, { role: 'pv' }), { pv: 800 });
  assert.deepEqual(shelly.parse({ 'switch:0': { apower: 410 } }, { role: 'pv' }), { pv: 410 });
  assert.deepEqual(shelly.parse({ meters: [{ power: 390 }] }, { role: 'pv' }), { pv: 390 });
  assert.deepEqual(shelly.parse({ total_power: 5 }, { role: 'grid', invert: true }), { grid: -5 });
  const two = { 'em1:0': { act_power: 5 }, 'em1:1': { act_power: 7 } };
  assert.throws(() => shelly.parse(two, { role: 'grid' }), /component/);
  assert.deepEqual(shelly.parse(two, { role: 'grid', component: 'em1:1' }), { grid: 7 });
});

test('EcoFlow: Signatur und Werte', () => {
  const h = ecoflow.signHeaders({ sn: 'X1' }, { accessKey: 'a', secretKey: 's' }, 123456, 99);
  const expected = createHmac('sha256', 's').update('sn=X1&accessKey=a&nonce=123456&timestamp=99').digest('hex');
  assert.equal(h.sign, expected);
  assert.deepEqual(ecoflow.parse({ online: true, quota: { powGetPv: 200, powGetPv2: 150 } }), { pv: 350 });
  assert.deepEqual(
    ecoflow.parse({ online: true, quota: { powGetPvSum: 500, powGetBpCms: -300, cmsBattSoc: 40 } }, { hasBattery: true }),
    { pv: 500, battery: -300, soc: 40 },
  );
  assert.deepEqual(
    ecoflow.parse({ online: true, quota: { powGetPvSum: 500, powGetBpCms: 0, cmsBattSoc: 0 } }, { hasBattery: false }),
    { pv: 500 },
  );
  assert.equal(ecoflow.parse({ online: false }).pv, 0);
  assert.throws(() => ecoflow.parse({ online: true, quota: {} }), /leere Antwort/);
});

test('SENEC: Schreibweisen der Felder', () => {
  const want = { pv: 3000, grid: -500, battery: 1200, soc: 70 };
  assert.deepEqual(senec.parse([{ battery: { power: 1200, soc: 70 }, meter: { production: 3000, grid_power: -500 } }], {}), want);
  assert.deepEqual(senec.parse([{ battery: { power: 1200, stateOfCharge: 70 }, meter: { production: 3000, gridPower: -500 } }], {}), want);
  assert.throws(() => senec.parse([], {}), /fehlt/);
});

test('Wallbox: wird gelesen und vom Haus getrennt', () => {
  const raw = [{
    battery: { power: 0, soc: 0 }, meter: { production: 0, grid_power: 4200 },
    evse: [{ charging_power: 3700, ev_connected: true }],
  }];
  const value = senec.parse(raw, {});
  assert.deepEqual(value.wallboxes, [{ power: 3700, connected: true }]);
  const s = combine([dev('senec', value)], NOW);
  assert.equal(s.load, 4200);
  assert.equal(s.house, 500);
  assert.equal(s.wallboxes.length, 1);

  raw[0].evse = [];
  assert.equal(senec.parse(raw, {}).wallboxes, undefined);
  raw[0].evse = [{ ev_connected: false }];
  assert.match(senec.parse(raw, {}).note, /Wallbox/);
});

test('Konfiguration: Pflichtfelder und Mindestintervall', () => {
  assert.throws(() => normalize({ devices: { senec: {} } }), /subscriptionKey/);
  const c = normalize({ devices: { senec: { subscriptionKey: 'x', intervalSeconds: 5 }, shelly: { enabled: false } } });
  assert.equal(c.devices.senec.intervalSeconds, 60);
  assert.equal(c.devices.shelly, undefined);
});

test('EcoFlow: Wechselrichter in der Geräteliste finden', () => {
  const stream = { sn: 'BK51ZE1B2H4H0029', deviceName: 'Balkon' };
  const plug = { sn: 'HW52ZDH4SF000001', deviceName: 'Steckdose' };
  assert.equal(ecoflow.findDevice([plug, stream], ''), stream);
  assert.equal(ecoflow.findDevice([plug, stream], ' bk51ze1b2h4h0029 '), stream);
  assert.throws(() => ecoflow.findDevice([plug, stream], 'BK51X'), (e) => /Balkon \(BK51…0029\)/.test(e.message) && !e.message.includes(stream.sn));
  assert.throws(() => ecoflow.findDevice([stream, { sn: 'BK11AAAA00000002' }], ''), /Bitte Seriennummer/);
  assert.throws(() => ecoflow.findDevice([], ''), /keine Geräte/);
  assert.deepEqual(ecoflow.parse({ online: true, quota: { '20_1.pv1InputWatts': 1200, '20_1.pv2InputWatts': 800 } }), { pv: 200 });
});

test('EcoFlow: Abfrage nutzt das Hauptgerät', async (t) => {
  const { createServer } = await import('node:http');
  let mainFails = false;
  const asked = [];
  const server = createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    asked.push(url.pathname + url.search);
    const ok = (data) => res.end(JSON.stringify({ code: '0', data }));
    if (url.pathname.endsWith('/list')) return ok([{ sn: 'BK51A', online: 1 }]);
    if (url.pathname.endsWith('/main/sn')) return mainFails ? res.end('{"code":"1006","message":"x"}') : ok({ sn: 'BK31B' });
    return ok(url.search.includes('BK31B') || mainFails ? { powGetPvSum: 321 } : { relay2Onoff: true });
  });
  await new Promise((r) => { server.listen(0, '127.0.0.1', r); });
  t.after(() => server.close());
  const cfg = { accessKey: 'a', secretKey: 's', serial: '', baseUrl: `http://127.0.0.1:${server.address().port}` };
  assert.deepEqual(ecoflow.parse(await ecoflow.fetchRaw(cfg)), { pv: 321 });
  assert.match(asked.at(-1), /quota\/all\?sn=BK31B/);
  mainFails = true;
  await ecoflow.fetchRaw(cfg);
  assert.match(asked.at(-1), /quota\/all\?sn=BK51A/);
  assert.deepEqual(ecoflow.parse({ online: true, quota: { gridConnectionPower: -519 } }), { pv: 519, note: 'aus Einspeiseleistung' });
  assert.deepEqual(ecoflow.parse({ online: true, quota: { powGetPv: 0, powGetPv2: 0, gridConnectionPower: 3 } }), { pv: 0 });
  assert.throws(() => ecoflow.parse({ online: true, quota: { gridConnectionPower: 5 } }, { hasBattery: true }), /keine PV-Werte/);
  assert.throws(() => ecoflow.parse({ online: true, quota: { mpptPow: 7, devSn: 'BK51GEHEIM' } }), (e) => /mpptPow=7/.test(e.message) && !e.message.includes('GEHEIM'));
});
