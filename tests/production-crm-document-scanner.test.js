import test from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import {createHash} from 'node:crypto';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createClamAvDocumentScanner} from '../server/production/crmDocumentScanner.js';

const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const input = (bytes = Buffer.from('CRM document')) => ({bytes, sha256: digest(bytes), contentType: 'text/plain'});

// A real local socket carrying synthetic clamd replies: protocol contract evidence,
// not proof of malware detection or an installed ClamAV signature database.
async function daemon(t, respond, {unix = false, host = '127.0.0.1', onConnect} = {}) {
  const sockets = new Set();
  const received = [];
  let connections = 0;
  const server = net.createServer(socket => {
    connections++;
    sockets.add(socket);
    socket.on('error', () => {});
    socket.on('close', () => sockets.delete(socket));
    onConnect?.(socket);
    let wire = Buffer.alloc(0);
    socket.on('data', data => {
      wire = Buffer.concat([wire, data]);
      if (wire.length < 10) return;
      assert.equal(wire.subarray(0, 10).toString(), 'zINSTREAM\0');
      let offset = 10;
      const chunks = [];
      while (offset + 4 <= wire.length) {
        const length = wire.readUInt32BE(offset);
        offset += 4;
        if (!length) {
          assert.equal(offset, wire.length, 'no data after the terminator');
          received.push({bytes: Buffer.concat(chunks), sizes: chunks.map(chunk => chunk.length)});
          respond(socket);
          return;
        }
        if (offset + length > wire.length) return;
        chunks.push(wire.subarray(offset, offset + length));
        offset += length;
      }
    });
  });
  const directory = unix ? await mkdtemp(join(tmpdir(), 'clam-')) : null;
  t.after(async () => {
    for (const socket of sockets) socket.destroy();
    await new Promise(resolve => server.close(resolve));
    if (directory) await rm(directory, {recursive: true, force: true});
  });
  const socketPath = directory && join(directory, 's');
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(unix ? {path: socketPath} : {host, port: 0}, resolve);
  });
  return {options: unix ? {socketPath} : {host, port: server.address().port}, received, connections: () => connections};
}

test('no configured scanner explicitly returns unavailable', async () => {
  const scanDocument = createClamAvDocumentScanner();
  assert.equal(typeof scanDocument, 'function');
  assert.deepEqual(await scanDocument(input()), {status: 'unavailable', reason: 'not_configured'});
});

test('configuration rejects nonlocal, ambiguous and unbounded settings', () => {
  for (const options of [
    {socketPath: 'relative.sock'}, {socketPath: '/tmp/clam\0sock'},
    {socketPath: '/tmp/clam.sock', host: '127.0.0.1', port: 3310},
    {host: 'localhost', port: 3310}, {host: '0.0.0.0', port: 3310},
    {host: '192.0.2.1', port: 3310}, {host: '::ffff:127.0.0.1', port: 3310},
    {host: '127.0.0.1'}, {port: 3310}, {host: '::1', port: 0},
    {host: '::1', port: 65536}, {host: '::1', port: '3310'},
    {timeoutMs: 0}, {timeoutMs: 30001}, {timeoutMs: Infinity},
    {maxBytes: 0}, {maxBytes: 1048577}, {maxBytes: 1.5},
    {maxReplyBytes: 0}, {maxReplyBytes: 8193}, {engine: 'fake'},
  ]) assert.throws(() => createClamAvDocumentScanner(options), TypeError, JSON.stringify(options));
});

for (const endpoint of [{unix: true}, {}, {host: '::1'}]) {
  test(`clean receipt binds exact framed bytes and engine (${JSON.stringify(endpoint)})`, async t => {
    const fake = await daemon(t, socket => socket.end('stream: OK\0'), endpoint);
    const scan = createClamAvDocumentScanner(fake.options);
    const request = input(Buffer.alloc(1048576, 0xa5));
    assert.deepEqual(await scan(request), {status: 'clean', sha256: request.sha256, engine: 'ClamAV'});
    assert.deepEqual(fake.received[0].bytes, request.bytes);
    assert.ok(fake.received[0].sizes.length > 1);
    assert.ok(fake.received[0].sizes.every(size => size <= 65536));
  });
}

test('EICAR-like FOUND reply is quarantined (synthetic protocol evidence only)', async t => {
  const fake = await daemon(t, socket => socket.end('stream: Win.Test.EICAR_HDB-1 FOUND\0'));
  const request = input();
  assert.deepEqual(await createClamAvDocumentScanner(fake.options)(request), {
    status: 'quarantined', sha256: request.sha256, engine: 'ClamAV',
  });
});

test('fragmented reply is accepted only when the complete response closes', async t => {
  const fake = await daemon(t, socket => {
    socket.write('stream: ');
    setImmediate(() => {socket.write('OK'); setImmediate(() => socket.end('\0'));});
  });
  assert.equal((await createClamAvDocumentScanner(fake.options)(input())).status, 'clean');
});

test('invalid bytes or SHA fail before connecting; configured byte bound is enforced', async t => {
  const fake = await daemon(t, socket => socket.end('stream: OK\0'));
  const scan = createClamAvDocumentScanner({...fake.options, maxBytes: 12});
  for (const request of [input(Buffer.alloc(0)), input(Buffer.alloc(13)),
    {...input(), bytes: 'CRM document'}, {...input(), sha256: '0'.repeat(64)},
    {...input(), sha256: input().sha256.toUpperCase()}, {...input(), sha256: null},
    {...input(), signal: {}}, null]) {
    assert.equal((await scan(request)).status, 'unavailable');
  }
  assert.equal(fake.connections(), 0);
  assert.equal((await scan(input())).status, 'clean');
});

test('caller mutation cannot change scanned bytes after SHA validation', async t => {
  const fake = await daemon(t, socket => socket.end('stream: OK\0'));
  const request = input();
  const original = Buffer.from(request.bytes);
  const pending = createClamAvDocumentScanner(fake.options)(request);
  request.bytes.fill(0);
  const receipt = await pending;
  assert.equal(receipt.sha256, digest(original));
  assert.deepEqual(fake.received[0].bytes, original);
});

for (const reply of ['', 'stream: OK', 'stream: OK\n', 'other: OK\0',
  'stream: NOT OK\0', 'stream:  FOUND\0', 'stream: scanner failed ERROR\0',
  'INSTREAM size limit exceeded. ERROR\0', 'stream: OK\0extra',
  'stream: OK\0stream: Eicar FOUND\0', 'stream: Eicar\nFORGED FOUND\0', 'stream: Eicar FOUND\0\n',
  Buffer.from([0xff, 0x00])]) {
  test(`malformed/error/disconnect reply fails closed: ${JSON.stringify(reply)}`, async t => {
    const fake = await daemon(t, socket => socket.end(reply));
    assert.equal((await createClamAvDocumentScanner(fake.options)(input())).status, 'unavailable');
  });
}

test('reply exceeding its byte budget fails before waiting for EOF', async t => {
  const fake = await daemon(t, socket => socket.write('x'.repeat(33)));
  assert.deepEqual(await createClamAvDocumentScanner({...fake.options, maxReplyBytes: 32})(input()),
    {status: 'unavailable', reason: 'reply_too_large'});
});

test('total deadline bounds silence and a slow trickle; no clean without EOF', async t => {
  for (const mode of ['silent', 'trickle', 'no_eof']) {
    const fake = await daemon(t, socket => {
      if (mode === 'trickle') {
        const timer = setInterval(() => socket.write('s'), 10);
        socket.on('close', () => clearInterval(timer));
      }
      if (mode === 'no_eof') socket.write('stream: OK\0');
    });
    const start = performance.now();
    assert.deepEqual(await createClamAvDocumentScanner({...fake.options, timeoutMs: 80})(input()),
      {status: 'unavailable', reason: 'timeout'});
    assert.ok(performance.now() - start < 1500);
  }
});

test('AbortSignal cancels active scans and pre-aborted scans never connect', async t => {
  const controller = new AbortController();
  const fake = await daemon(t, () => controller.abort());
  const scan = createClamAvDocumentScanner(fake.options);
  assert.deepEqual(await scan({...input(), signal: controller.signal}), {status: 'unavailable', reason: 'aborted'});
  const count = fake.connections();
  assert.equal((await scan({...input(), signal: controller.signal})).reason, 'aborted');
  assert.equal(fake.connections(), count);
});

test('disconnect while uploading and missing Unix socket are unavailable', async t => {
  const fake = await daemon(t, () => {}, {onConnect: socket => socket.destroy()});
  assert.equal((await createClamAvDocumentScanner(fake.options)(input(Buffer.alloc(1048576)))).status, 'unavailable');
  const directory = await mkdtemp(join(tmpdir(), 'clam-'));
  t.after(() => rm(directory, {recursive: true, force: true}));
  assert.equal((await createClamAvDocumentScanner({socketPath: join(directory, 'absent')})(input())).status, 'unavailable');
});
