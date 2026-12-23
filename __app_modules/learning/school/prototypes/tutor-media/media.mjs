/** Starts a disposable LiveKit with new credentials, on loopback unless told otherwise. */
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';

export async function startMediaServer({ binary, address = '127.0.0.1', port = 27880, log = () => {} }) {
  const key = 'prototype', secret = randomBytes(32).toString('hex');
  const config = JSON.stringify({ port, bind_addresses: [address], keys: { [key]: secret }, logging: { level: process.env.LIVEKIT_LOG ?? 'info', pion_level: 'warn' }, room: { auto_create: false },
    token_revocation: { enabled: true, ttl: '15m' },
    rtc: { udp_port: port + 2, tcp_port: port + 1, node_ip: address, use_external_ip: false, enable_loopback_candidate: true, ips: { includes: [address + '/32'] } },
    turn: { enabled: true, domain: address, udp_port: port + 3, relay_range_start: port + 10, relay_range_end: port + 40,
      // By default TURN refuses private and loopback peers, which keeps it out of a home network. This test's server has a private address, so it is named here.
      allow_restricted_peer_cidrs: [address + '/32'] } });
  const child = spawn(binary, [], { env: { PATH: process.env.PATH, LIVEKIT_CONFIG: config }, stdio: ['ignore', 'pipe', 'pipe'] });
  const exited = new Promise(resolve => child.once('exit', resolve));
  child.stdout.on('data', data => log(String(data))); child.stderr.on('data', data => log(String(data)));
  const url = `http://${address}:${port}`;
  for (let tries = 0; ; tries += 1) {
    if (await fetch(url).then(response => response.ok, () => false)) break;
    if (tries > 100 || child.exitCode !== null) throw new Error('LiveKit did not start');
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  return { url, key, secret, pid: child.pid, stop: async () => { child.kill('SIGKILL'); await exited; } };
}
