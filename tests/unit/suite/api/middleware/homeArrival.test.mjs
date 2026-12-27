import { describe, it, expect } from 'vitest';
import { arrivesFromHome, defaultGateways } from '#system/http/homeArrival.mjs';

const PROXY = '172.18.0.51';
const HOME = '192.168.1.40';
const VISITOR = '203.0.113.9';
const EDGE = '162.158.10.20';
const GATEWAY = '172.18.0.1';
const from = (peer, headers = {}) => arrivesFromHome({ socket: { remoteAddress: peer }, headers }, { gateways: [GATEWAY] });
// What the reverse proxy sends: it appends its own peer to the chain and overwrites X-Real-IP.
const viaProxy = (peer, chain = '', extra = {}) => from(PROXY, {
  'x-forwarded-proto': 'https', 'x-forwarded-scheme': 'https', 'x-real-ip': peer,
  'x-forwarded-for': [chain, peer].filter(Boolean).join(', '), ...extra,
});

describe('arrivesFromHome', () => {
  it.each([
    ['a house device straight to the app', from(HOME)],
    ['the same in IPv4-mapped form', from('::ffff:192.168.1.40')],
    ['this machine', from('127.0.0.1')],
    ['this machine over IPv6', from('::1')],
    ['a house device by the public name, through the proxy in the house', viaProxy(HOME)],
    ['a house device whose chain already names a house address', viaProxy(HOME, '192.168.1.7')],
  ])('is home for %s', (_name, home) => expect(home).toBe(true));

  it.each([
    ['a visitor through the edge network', viaProxy(EDGE, VISITOR)],
    ['a visitor straight to the proxy', viaProxy(VISITOR)],
    ['a forged house address in front of the chain', viaProxy(EDGE, `${HOME}, ${VISITOR}`)],
    ['a chain forged with many house addresses', viaProxy(EDGE, `127.0.0.1, ${HOME}, 192.168.1.2, ${VISITOR}`)],
    // The proxy believes X-Real-IP from its trusted peers, so a forged one becomes its $remote_addr.
    ['a forged X-Real-IP the proxy believed', viaProxy(HOME, `${HOME}, ${VISITOR}`)],
    ['a forged X-Real-IP with only the edge address left', viaProxy(HOME, EDGE)],
    ['a forged X-Real-IP and no public address, but the mark of the edge', viaProxy(HOME, HOME, { 'cf-ray': 'x' })],
    ['a forged CF-Connecting-IP', viaProxy(HOME, '', { 'cf-connecting-ip': HOME })],
    ['a Forwarded header', viaProxy(HOME, '', { forwarded: `for=${HOME}` })],
    ['a public X-Real-IP over a house chain', viaProxy(HOME, '', { 'x-real-ip': VISITOR })],
    ['a public peer that claims to be home', from(VISITOR, { 'x-forwarded-for': HOME, 'x-real-ip': HOME })],
    ['a public peer', from(VISITOR)],
    ['an IPv6 visitor', from('2001:db8::9')],
    ['an IPv6 visitor in the chain', viaProxy(EDGE, '2001:db8::9')],
    ['a local-use IPv6 address, which is not told apart', from('fd00::9')],
    ['no peer address', from(undefined)],
    ['an empty peer address', from('')],
    ['an empty chain', from(PROXY, { 'x-forwarded-for': '' })],
    ['a chain with a gap', from(PROXY, { 'x-forwarded-for': `${HOME}, , ${HOME}` })],
    ['a chain that is no address', from(PROXY, { 'x-forwarded-for': 'unknown' })],
    ['an address with a port', from(PROXY, { 'x-forwarded-for': `${HOME}:443` })],
    ['an address in a shortened form', from(PROXY, { 'x-forwarded-for': '10.1' })],
    ['a proxy that does not say for whom', from(PROXY, { 'x-forwarded-proto': 'https' })],
    ['X-Real-IP without a chain', from(PROXY, { 'x-real-ip': HOME })],
    ['the container gateway, behind which the visitor is lost', from(GATEWAY)],
    ['the container gateway through the proxy', viaProxy(GATEWAY)],
  ])('is outside for %s', (_name, home) => expect(home).toBe(false));

  it('reads the default gateways of this machine', () => {
    const header = 'Iface\tDestination\tGateway\tFlags\n';
    expect(defaultGateways(`${header}eth0\t00000000\t010012AC\t0003\neth0\t000012AC\t00000000\t0001\n`)).toEqual([GATEWAY]);
    expect(defaultGateways('')).toEqual([]);
  });
});
