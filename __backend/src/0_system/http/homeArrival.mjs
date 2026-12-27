import { BlockList, isIP } from 'node:net';
import { readTextFromPath } from '#system/utils/FileIO.mjs';

const house = new BlockList();
for (const [address, bits] of [['10.0.0.0', 8], ['172.16.0.0', 12], ['192.168.0.0', 16], ['127.0.0.0', 8]]) {
  house.addSubnet(address, bits, 'ipv4');
}

// A visitor the edge network brought. It sets these itself and nothing in the house sends them.
const EDGE = ['cf-connecting-ip', 'cf-connecting-ipv6', 'cf-ray', 'cf-visitor', 'true-client-ip', 'cdn-loop', 'forwarded'];
// A proxy passed this on, so the peer is the proxy and says nothing about the visitor.
const PROXY = ['x-real-ip', 'x-forwarded-proto', 'x-forwarded-host', 'x-forwarded-scheme', 'x-forwarded-port', 'via'];

/**
 * Whether a request certainly comes from the house network. Any doubt is "no".
 *
 * The socket peer alone cannot say: behind the reverse proxy it is always the
 * proxy, a private address, whoever the visitor is. So every address on the way
 * must be a house address: the peer, X-Real-IP and the WHOLE X-Forwarded-For
 * chain, not one entry of it. A visitor can add house addresses to that chain
 * but cannot take out the public one the proxies add.
 *
 * IPv6 is not told apart here, except loopback, and counts as outside.
 *
 * @param {{ headers: Object, socket?: { remoteAddress?: string } }} req
 * @param {{ gateways?: string[] }} [options] - addresses that stand for somebody
 *   else (see defaultGateways). One of them on the way means the visitor is unknown.
 * @returns {boolean}
 */
export function arrivesFromHome(req, { gateways = [] } = {}) {
  const headers = req.headers ?? {};
  const isHouse = value => {
    const address = String(value ?? '').trim().replace(/^::ffff:(?=\d+\.)/i, '');
    if (address === '::1') return true;
    return isIP(address) === 4 && house.check(address, 'ipv4') && !gateways.includes(address);
  };
  if (!isHouse(req.socket?.remoteAddress)) return false;
  if (EDGE.some(name => headers[name] !== undefined)) return false;
  const chain = headers['x-forwarded-for'];
  if (chain === undefined) return !PROXY.some(name => headers[name] !== undefined);
  if (!String(chain).split(',').every(isHouse)) return false;
  return headers['x-real-ip'] === undefined || isHouse(headers['x-real-ip']);
}

/**
 * This machine's default gateways. In a container the gateway is also the peer of
 * every visitor whose own address was lost on the way in, IPv6 visitors among them.
 *
 * @param {string} [routes] - the text of /proc/net/route
 * @returns {string[]} IPv4 addresses; empty where the system has no such file
 */
export function defaultGateways(routes = readRoutes()) {
  return routes.split('\n').slice(1).map(line => line.trim().split(/\s+/))
    .filter(([, destination, gateway]) => destination === '00000000' && /^[0-9A-F]{8}$/i.test(gateway ?? '') && !/^0+$/.test(gateway))
    .map(([, , gateway]) => gateway.match(/../g).reverse().map(byte => parseInt(byte, 16)).join('.'));
}

function readRoutes() {
  try { return readTextFromPath('/proc/net/route') ?? ''; } catch { return ''; }
}
