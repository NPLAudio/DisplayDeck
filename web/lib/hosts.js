'use strict';
// Which names may be used to reach the server. A web page on another site can point its own domain name at this
// PC ("DNS rebinding") and would then look like a same-origin, even local, caller. So only an IP address, localhost
// or this computer's own name is accepted.

const net = require('net');
const os = require('os');

function hostName(header) {
  const h = String(header || '').trim().toLowerCase();
  if (!h) return '';
  if (h.startsWith('[')) return h.slice(1, h.indexOf(']'));
  const colon = h.lastIndexOf(':');
  return colon > -1 && h.indexOf(':') === colon ? h.slice(0, colon) : h;
}

function allowedHost(header, computer = os.hostname()) {
  const name = hostName(header).replace(/\.$/, '');
  if (!name) return false;
  if (net.isIP(name) || name === 'localhost') return true;
  const me = String(computer).toLowerCase();
  if (name === me || name === `${me}.local` || name === `${me}.lan` || name === `${me}.home` || name === `${me}.home.arpa`) return true;
  return name.startsWith(`${me}.`) && name.endsWith('.ts.net'); // Tailscale's names for this PC
}

module.exports = { allowedHost, hostName };
