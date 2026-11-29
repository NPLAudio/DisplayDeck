'use strict';
// The remote mouse and the check on which names may reach the server, against a stand-in for the Windows helper
// (the real pointer is never moved).
const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync, spawn } = require('child_process');
const fs = require('fs');
const http = require('http');
const net = require('net');
const os = require('os');
const path = require('path');

const { toLine } = require('../lib/mouse');
const { allowedHost } = require('../lib/hosts');

const csc = 'C:\\Windows\\Microsoft.NET\\Framework64\\v4.0.30319\\csc.exe';
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'dd-mouse-'));
const fake = path.join(work, 'fake-ctl.exe');
const skip = !fs.existsSync(csc) && 'needs the .NET Framework compiler';
if (!skip) execFileSync(csc, ['/nologo', `/out:${fake}`, path.join(__dirname, 'fake-ctl', 'FakeCtl.cs')]);

test('only known mouse events become commands, with large values limited', () => {
  assert.equal(toLine({ move: [10.4, -3.6] }), 'm 10 -4');
  assert.equal(toLine({ move: [999999, -999999] }), 'm 4000 -4000');
  assert.equal(toLine({ scroll: [-120, 0] }), 'w -120 0');
  assert.equal(toLine({ button: 'right', action: 'click' }), 'b right click');
  for (const bad of [null, 'x', {}, { move: ['a', 1] }, { move: 5 }, { button: 'side', action: 'down' }, { button: 'left', action: 'hold' }, { key: 'a' }, { keep: true }]) {
    assert.equal(toLine(bad), null, JSON.stringify(bad));
  }
  // nothing from the browser can add a second command line
  assert.equal(toLine({ button: 'left\nb right', action: 'down' }), null);
});

test('only an IP address, localhost or this computer\'s name may be used to reach the server', () => {
  for (const ok of ['127.0.0.1:8765', '192.168.1.20:8765', '[::1]:8765', 'localhost:8765', 'MyPC:8765', 'mypc.local', 'mypc.lan:8765', 'mypc.tail1234.ts.net:8765', '10.0.0.4']) {
    assert.equal(allowedHost(ok, 'MyPC'), true, ok);
  }
  for (const bad of ['', undefined, 'evil.example:8765', '127.0.0.1.evil.example', 'mypc.evil.example', 'otherpc:8765', 'localhost.evil.example', 'evil.ts.net']) {
    assert.equal(allowedHost(bad, 'MyPC'), false, String(bad));
  }
});

function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); });
    s.on('error', reject);
  });
}
function request(port, method, p, body, headers = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path: p, method, headers: { 'Content-Type': 'application/json', ...headers } }, (res) => {
      let data = '';
      res.on('data', (c) => (data += c));
      res.on('end', () => { let json = null; try { json = JSON.parse(data); } catch (_) { /* html */ } resolve({ status: res.statusCode, json, text: data }); });
    });
    req.on('error', reject);
    req.end(body ? JSON.stringify(body) : undefined);
  });
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function withServer(env, fn) {
  const dir = fs.mkdtempSync(path.join(work, 'srv-'));
  const log = path.join(dir, 'calls.log');
  const port = await freePort();
  const child = spawn(process.execPath, ['server.js'], {
    cwd: path.resolve(__dirname, '..'),
    env: { ...process.env, ...env, PORT: String(port), HOST: '127.0.0.1', PROFILES_DIR: path.join(dir, 'profiles'), STATE_FILE: path.join(dir, 'state.json'), DISPLAYDECK_CTL: fake, FAKE_CTL_LOG: log },
    stdio: 'ignore',
  });
  const lines = () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').split('\n').map((l) => l.trim()).filter((l) => l.startsWith('mouse ') || l === 'mouse-end') : []);
  const until = async (pred) => { for (let i = 0; i < 60 && !pred(lines()); i++) await sleep(50); return lines(); };
  try {
    for (let i = 0; i < 50; i++) { try { await request(port, 'GET', '/app.css'); break; } catch (_) { await sleep(100); } }
    await fn(port, lines, until);
  } finally { child.kill(); }
}
const on = (port) => request(port, 'POST', '/api/settings', { remoteMouse: true });
const send = (port, events, headers) => request(port, 'POST', '/api/mouse', { events }, headers);

test('the remote mouse is off until turned on, and nothing reaches the helper', { skip }, async () => {
  await withServer({}, async (port, lines) => {
    assert.equal((await request(port, 'GET', '/api/settings')).json.settings.remoteMouse, false);
    const r = await send(port, [{ button: 'left', action: 'click' }]);
    assert.equal(r.status, 403);
    assert.match(r.json.error, /Remote mouse is off/);
    assert.equal((await request(port, 'POST', '/api/settings', { remoteMouse: 'yes' })).status, 400);
    await sleep(200);
    assert.deepEqual(lines(), []);
  });
});

test('events are passed to one running helper, in order', { skip }, async () => {
  await withServer({}, async (port, lines, until) => {
    assert.equal((await on(port)).status, 200);
    assert.equal((await send(port, [{ move: [5, 6] }, { junk: 1 }, { button: 'left', action: 'click' }])).json.sent, 2);
    assert.equal((await send(port, [{ scroll: [120, 0] }])).json.sent, 1);
    const got = await until((l) => l.length >= 3);
    assert.deepEqual(got, ['mouse m 5 6', 'mouse b left click', 'mouse w 120 0']);
    assert.equal((await send(port, 'nope')).status, 400);
    assert.equal((await send(port, new Array(201).fill({ move: [1, 1] }))).status, 400);
  });
});

test('turning it off closes the helper', { skip }, async () => {
  await withServer({}, async (port, lines, until) => {
    await on(port);
    await send(port, [{ move: [1, 1] }]);
    await request(port, 'POST', '/api/settings', { remoteMouse: false });
    assert.ok((await until((l) => l.includes('mouse-end'))).includes('mouse-end'));
    assert.equal((await send(port, [{ move: [1, 1] }])).status, 403);
  });
});

test('a button held with no further word is let go, unless the page says it is still there', { skip }, async () => {
  await withServer({ MOUSE_HELD_MS: '500' }, async (port, lines, until) => {
    await on(port);
    await send(port, [{ button: 'left', action: 'down' }]);
    for (let i = 0; i < 4; i++) { await sleep(200); await send(port, [{ keep: true }]); }
    assert.ok(!lines().includes('mouse b left up'), 'still held while the page keeps saying so');
    assert.ok((await until((l) => l.includes('mouse b left up'))).includes('mouse b left up'), 'released after it goes quiet');
  });
});

test('the helper stops when nothing has come for a while', { skip }, async () => {
  await withServer({ MOUSE_IDLE_MS: '300' }, async (port, lines, until) => {
    await on(port);
    await send(port, [{ move: [1, 1] }]);
    assert.ok((await until((l) => l.includes('mouse-end'))).includes('mouse-end'));
    await send(port, [{ move: [2, 2] }]); // and starts again when needed
    assert.ok((await until((l) => l.includes('mouse m 2 2'))).includes('mouse m 2 2'));
  });
});

test('other sites are refused: wrong origin, a form post, or a borrowed domain name', { skip }, async () => {
  await withServer({}, async (port, lines) => {
    await on(port);
    assert.equal((await send(port, [{ move: [1, 1] }], { Origin: 'http://evil.example' })).status, 403);
    assert.equal((await send(port, [{ move: [1, 1] }], { 'Content-Type': 'text/plain' })).status, 415);
    // DNS rebinding: the origin matches the host, and the connection is local, but the name is not ours
    const rebound = { Host: `evil.example:${port}`, Origin: `http://evil.example:${port}` };
    assert.equal((await send(port, [{ move: [1, 1] }], rebound)).status, 403);
    assert.equal((await request(port, 'GET', '/api/profiles', null, rebound)).status, 403);
    assert.equal((await request(port, 'POST', '/api/settings', { remoteMouse: false }, rebound)).status, 403);
    await sleep(200);
    assert.deepEqual(lines(), []);
  });
});

test('the Mouse page is served', { skip }, async () => {
  await withServer({}, async (port) => {
    const r = await request(port, 'GET', '/mouse');
    assert.equal(r.status, 200);
    assert.match(r.text, /id="pad"/);
  });
});

// ---------- the keyboard ----------

const typed = (text) => `t ${Buffer.from(text, 'utf8').toString('base64')}`;

test('keys and text become commands; unknown keys, modifiers and control characters do not', () => {
  assert.equal(toLine({ key: 'F5' }), 'k F5 -');
  assert.equal(toLine({ key: 'C', mods: ['shift', 'ctrl'] }), 'k C ctrl,shift');
  assert.equal(toLine({ text: 'Hi there\n' }), typed('Hi there\n'));
  assert.equal(toLine({ text: 'a\u0007b\u001bc' }), typed('abc'));
  for (const bad of [{ key: 'F25' }, { key: 'Sleep' }, { key: 'a' }, { key: 'C', mods: ['hyper'] }, { key: 'C', mods: 'ctrl' }, { key: 'C\nb left click' }, { text: '' }, { text: '\u0001' }, { text: 'x'.repeat(501) }]) {
    assert.equal(toLine(bad), null, JSON.stringify(bad));
  }
  // text with new lines stays one command line
  assert.ok(!toLine({ text: 'a\nb left down' }).includes('\n'));
});

test('the keyboard is turned on separately from the mouse', { skip }, async () => {
  await withServer({}, async (port, lines, until) => {
    await on(port); // mouse only
    const refused = await send(port, [{ move: [1, 1] }, { text: 'hello' }]);
    assert.equal(refused.status, 403);
    assert.match(refused.json.error, /Remote keyboard is off/);
    await sleep(200);
    assert.deepEqual(lines(), [], 'nothing from the refused batch was sent');

    await request(port, 'POST', '/api/settings', { remoteMouse: false, remoteKeyboard: true });
    const mouseNow = await send(port, [{ button: 'left', action: 'click' }]);
    assert.equal(mouseNow.status, 403);
    assert.match(mouseNow.json.error, /Remote mouse is off/);
    assert.equal((await send(port, [{ text: 'hello' }, { key: 'Enter' }, { key: 'V', mods: ['ctrl'] }])).json.sent, 3);
    assert.deepEqual(await until((l) => l.length >= 3), [`mouse ${typed('hello')}`, 'mouse k Enter -', 'mouse k V ctrl']);

    await request(port, 'POST', '/api/settings', { remoteKeyboard: false });
    assert.equal((await send(port, [{ text: 'x' }])).status, 403);
    assert.equal((await request(port, 'POST', '/api/settings', { remoteKeyboard: 1 })).status, 400);
  });
});

test('every key on the page is one the server accepts', () => {
  const page = fs.readFileSync(path.join(__dirname, '..', 'public', 'mouse.html'), 'utf8');
  const sent = [];
  for (const block of page.matchAll(/fill\('(mainKeys|navKeys|shortKeys|moreKeys)', (\[[\s\S]*?\])\);/g)) {
    for (const [, key, mods] of Function('return ' + block[2])()) sent.push({ key, mods: mods || [] });
  }
  for (let i = 1; i <= 12; i++) sent.push({ key: `F${i}` });
  assert.ok(sent.length > 40, `found ${sent.length}`);
  for (const ev of sent) assert.ok(toLine(ev), JSON.stringify(ev));
});
