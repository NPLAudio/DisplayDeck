'use strict';
// Remote mouse and keyboard: passes input from a signed-in browser to a helper process that stays running while it
// keeps coming. Each is off unless turned on from the PC.

const { spawn } = require('child_process');

const MAX_EVENTS = 200;
const BUTTONS = ['left', 'right', 'middle'];
const IDLE_MS = Number(process.env.MOUSE_IDLE_MS) || 60000; // stop the helper after this long without input
const HELD_MS = Number(process.env.MOUSE_HELD_MS) || 8000;  // a button still held this long without input is let go

const int = (v, limit) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.max(-limit, Math.min(limit, n)) : null;
};

const MAX_TEXT = 500;
const MODIFIERS = ['ctrl', 'alt', 'shift', 'win'];
const KEYS = new Set([
  'Enter', 'Backspace', 'Tab', 'Escape', 'Space', 'CapsLock', 'Delete', 'Insert', 'Home', 'End', 'PageUp', 'PageDown',
  'Left', 'Up', 'Right', 'Down', 'PrintScreen', 'Win', 'Menu',
  'VolumeMute', 'VolumeDown', 'VolumeUp', 'MediaPrevious', 'MediaPlayPause', 'MediaNext',
  ...'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789',
  ...Array.from({ length: 24 }, (_, i) => `F${i + 1}`),
]);
const isKeyboard = (line) => line.startsWith('k ') || line.startsWith('t ');

// One event from the browser -> one command line for the helper, or null if it is not one we know.
//   { move: [dx, dy] }   { scroll: [vertical, horizontal] }   { button: 'left', action: 'down' | 'up' | 'click' }
//   { key: 'F5', mods: ['ctrl'] }   { text: 'typed characters' }
function toLine(ev) {
  if (!ev || typeof ev !== 'object') return null;
  if (typeof ev.text === 'string') {
    // New lines and tabs are typed; other control characters are dropped. Sent encoded, so text stays on one line.
    const text = ev.text.replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, '');
    return text && text.length <= MAX_TEXT ? `t ${Buffer.from(text, 'utf8').toString('base64')}` : null;
  }
  if (typeof ev.key === 'string') {
    const mods = ev.mods === undefined ? [] : ev.mods;
    if (!KEYS.has(ev.key) || !Array.isArray(mods) || !mods.every((m) => MODIFIERS.includes(m))) return null;
    const wanted = MODIFIERS.filter((m) => mods.includes(m));
    return `k ${ev.key} ${wanted.join(',') || '-'}`;
  }
  if (Array.isArray(ev.move)) {
    const x = int(ev.move[0], 4000), y = int(ev.move[1], 4000);
    return x === null || y === null ? null : `m ${x} ${y}`;
  }
  if (Array.isArray(ev.scroll)) {
    const v = int(ev.scroll[0], 1200), h = int(ev.scroll[1], 1200);
    return v === null || h === null ? null : `w ${v} ${h}`;
  }
  if (BUTTONS.includes(ev.button) && ['down', 'up', 'click'].includes(ev.action)) return `b ${ev.button} ${ev.action}`;
  return null;
}

const OFF = {
  mouse: 'Remote mouse is off. Turn it on in DisplayDeck on the PC (Settings, or the tray menu).',
  keyboard: 'Remote keyboard is off. Turn it on in DisplayDeck on the PC (Settings, or the tray menu).',
};

let helper = null; // { child, ctl, held: Set, idleTimer, heldTimer }

function stop() {
  const h = helper;
  if (!h) return;
  helper = null;
  clearTimeout(h.idleTimer);
  clearTimeout(h.heldTimer);
  try { h.child.stdin.end(); } catch (_) { /* already gone */ } // the helper releases held buttons and exits
}

function start(cfg) {
  if (helper && helper.ctl === cfg.ctl) return helper;
  stop();
  const child = spawn(cfg.ctl, ['mouse', 'serve'], { windowsHide: true, stdio: ['pipe', 'ignore', 'ignore'] });
  const h = { child, ctl: cfg.ctl, held: new Set(), idleTimer: null, heldTimer: null };
  const gone = () => { if (helper === h) { clearTimeout(h.idleTimer); clearTimeout(h.heldTimer); helper = null; } };
  child.on('error', gone);
  child.on('exit', gone);
  child.stdin.on('error', gone);
  helper = h;
  return h;
}

// Sends a batch of events in order. Returns how many were understood.
function send(cfg, events) {
  if (!Array.isArray(events) || events.length > MAX_EVENTS) throw Object.assign(new Error('Send a list of at most 200 mouse events.'), { status: 400 });
  const lines = events.map(toLine).filter(Boolean);
  // The mouse and the keyboard are turned on separately. A batch that needs one that is off is refused whole.
  if (lines.some(isKeyboard) && !cfg.remoteKeyboard) throw Object.assign(new Error(OFF.keyboard), { status: 403 });
  if (lines.some((l) => !isKeyboard(l)) && !cfg.remoteMouse) throw Object.assign(new Error(OFF.mouse), { status: 403 });
  // { keep: true } sends nothing to Windows; it says a held button is still wanted.
  const keep = !!helper && events.some((e) => e && e.keep === true);
  if (!lines.length && !keep) return 0;
  const h = lines.length ? start(cfg) : helper;
  for (const line of lines) {
    const [kind, button, action] = line.split(' ');
    if (kind === 'b') { if (action === 'down') h.held.add(button); else h.held.delete(button); }
  }
  if (lines.length) h.child.stdin.write(lines.join('\n') + '\n');
  clearTimeout(h.idleTimer);
  clearTimeout(h.heldTimer);
  h.idleTimer = setTimeout(stop, IDLE_MS);
  h.idleTimer.unref();
  if (h.held.size) {
    // The phone went to sleep or lost the network mid-drag: do not leave the button stuck down.
    h.heldTimer = setTimeout(() => {
      if (helper !== h) return;
      h.child.stdin.write([...h.held].map((b) => `b ${b} up`).join('\n') + '\n');
      h.held.clear();
    }, HELD_MS);
    h.heldTimer.unref();
  }
  return lines.length;
}

module.exports = { toLine, send, stop, OFF, KEYS };
