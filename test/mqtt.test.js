import test from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { subscribe } from '../src/mqtt.js';
import { unwrap } from '../src/devices/ecoflow.js';

async function broker(t, onData) {
  const server = net.createServer((s) => { s.on('error', () => {}); s.on('data', (d) => onData(s, d)); });
  await new Promise((r) => { server.listen(0, '127.0.0.1', r); });
  t.after(() => server.close());
  return { host: '127.0.0.1', port: server.address().port, secure: false, username: 'u', password: 'p', clientId: 'c', topics: ['a/b'] };
}

test('MQTT: Abo und zerstückelte, große Meldung', async (t) => {
  const payload = Buffer.from(JSON.stringify({ fill: 'x'.repeat(300), powGetPv: 7 }));
  const body = Buffer.concat([Buffer.from([0, 3]), Buffer.from('a/b'), payload]);
  const message = Buffer.concat([Buffer.from([0x30, (body.length % 128) | 128, body.length >> 7]), body]);
  const options = await broker(t, (s, d) => {
    if (d[0] === 0x10) s.write(Buffer.from([0x20, 2, 0, 0]));
    if (d[0] === 0x82) {
      s.write(Buffer.from([0x90, 3, 0, 1, 0]));
      s.write(message.subarray(0, 2));
      setTimeout(() => s.write(message.subarray(2, 100)), 20);
      setTimeout(() => s.write(message.subarray(100)), 40);
    }
  });
  let client;
  const got = await new Promise((resolve, reject) => {
    client = subscribe({ ...options, onClose: reject, onMessage: (topic, data) => resolve([topic, JSON.parse(data).powGetPv]) });
  });
  client.close();
  assert.deepEqual(got, ['a/b', 7]);
});

test('MQTT: abgelehnte Anmeldung wird gemeldet', async (t) => {
  const options = await broker(t, (s) => s.write(Buffer.from([0x20, 2, 0, 4])));
  const err = await new Promise((r) => { subscribe({ ...options, onMessage() {}, onClose: r }); });
  assert.match(err.message, /Zugangsdaten/);
});

test('EcoFlow: Meldungen flach oder verpackt, Unlesbares wird ignoriert', () => {
  assert.deepEqual(unwrap('{"a":1}'), { a: 1 });
  assert.deepEqual(unwrap('{"id":"1","params":{"a":1}}'), { a: 1 });
  for (const bad of ['kaputt{', 'null', '[1]', '5']) assert.deepEqual(unwrap(bad), {});
});
