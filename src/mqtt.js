import net from 'node:net';
import tls from 'node:tls';

const KEEPALIVE_S = 60;
const REFUSED = { 1: 'Version', 2: 'Kennung', 3: 'Server nicht bereit', 4: 'Zugangsdaten', 5: 'keine Berechtigung' };

const text = (value) => {
  const body = Buffer.from(value);
  const size = Buffer.alloc(2);
  size.writeUInt16BE(body.length);
  return Buffer.concat([size, body]);
};

function packet(head, ...parts) {
  const body = Buffer.concat(parts);
  const size = [];
  let left = body.length;
  do {
    size.push((left % 128) | (left > 127 ? 128 : 0));
    left = Math.floor(left / 128);
  } while (left > 0);
  return Buffer.concat([Buffer.from([head, ...size]), body]);
}

/** Erstes vollständiges Paket im Puffer oder null, wenn noch Daten fehlen. */
function take(buffer) {
  let size = 0;
  for (let i = 1; i <= 4; i += 1) {
    if (i >= buffer.length) return null;
    size += (buffer[i] & 127) * 128 ** (i - 1);
    if (buffer[i] < 128) {
      const end = i + 1 + size;
      return buffer.length < end ? null : { head: buffer[0], body: buffer.subarray(i + 1, end), rest: buffer.subarray(end) };
    }
  }
  throw new Error('ungültige Daten');
}

/**
 * Nur lesender MQTT-Empfänger (3.1.1), eine Verbindung ohne eigene Wiederholung.
 * onMessage(topic, Buffer), onReady() nach bestätigtem Abo, onClose(Error) genau einmal.
 */
export function subscribe({ host, port, secure, username, password, clientId, topics, onMessage, onReady, onClose }) {
  const socket = secure ? tls.connect({ host, port, servername: host }) : net.connect({ host, port });
  let buffer = Buffer.alloc(0);
  let reason = null;
  let heard = Date.now();
  const fail = (message) => {
    reason ??= new Error(message);
    socket.destroy();
  };
  const timer = setInterval(() => {
    if (Date.now() - heard > KEEPALIVE_S * 2000) fail('keine Antwort');
    else if (socket.writable) socket.write(packet(0xc0));
  }, KEEPALIVE_S * 500);
  const start = setTimeout(() => fail('Zeitüberschreitung'), 20_000);

  socket.once(secure ? 'secureConnect' : 'connect', () => {
    socket.write(packet(0x10, text('MQTT'), Buffer.from([4, 0xc2, 0, KEEPALIVE_S]), text(clientId), text(username), text(password)));
  });
  socket.on('data', (chunk) => {
    heard = Date.now();
    buffer = Buffer.concat([buffer, chunk]);
    try {
      for (let p = take(buffer); p; p = take(buffer)) {
        buffer = p.rest;
        const type = p.head >> 4;
        if (type === 2) {
          if (p.body[1] !== 0) return fail(`Anmeldung abgelehnt (${REFUSED[p.body[1]] ?? p.body[1]})`);
          socket.write(packet(0x82, Buffer.from([0, 1]), ...topics.flatMap((t) => [text(t), Buffer.from([0])])));
        } else if (type === 9) {
          if (p.body.subarray(2).every((code) => code === 0x80)) return fail('Abo abgelehnt');
          clearTimeout(start);
          onReady?.();
        } else if (type === 3) {
          const end = 2 + p.body.readUInt16BE(0);
          const qos = (p.head >> 1) & 3;
          onMessage(p.body.subarray(2, end).toString(), p.body.subarray(qos ? end + 2 : end));
          if (qos === 1) socket.write(packet(0x40, p.body.subarray(end, end + 2)));
        }
      }
    } catch (err) {
      fail(err.message);
    }
  });
  socket.on('error', (err) => { reason ??= new Error(err.code ?? err.message); });
  socket.once('close', () => {
    clearInterval(timer);
    clearTimeout(start);
    onClose(reason ?? new Error('Verbindung beendet'));
  });
  return { close: () => socket.destroy() };
}
