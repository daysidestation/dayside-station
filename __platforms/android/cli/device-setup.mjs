#!/usr/bin/env node
// What a device needs outside our own app: its home app, permissions, Android settings,
// and which of the maker's apps are switched off. A factory reset loses all of it, so it
// is written down as `setup:` in the device file and checked or put back from there.
//
//   device-setup.mjs <device> check|apply [--serial <adb serial>]
//
// Works over ADB. `apply` changes only what differs, then checks again. Everything it does
// can be undone: a package is switched off with disable-user, never removed.
import { execFile } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { parse } from 'yaml';
import { devicesDir } from '../tools/devices-dir.mjs';

const run = promisify(execFile);
const KIOSK_HOME = 'dev.daysidestation.dayside.cap.lockdown.shell.KioskHome';
const ACCESSIBILITY = 'dev.daysidestation.dayside.cap.accessibility.shell.DaysideAccessibilityService';
const KEYS = ['home', 'accessibility', 'batteryExempt', 'permissions', 'appops', 'settings', 'disabledPackages',
  'keepPackages', 'bluetooth', 'byHand'];
const NAME = /^[A-Za-z][\w.]*$/;
const VALUE = /^[\w.:/-]+$/;

/** What is wrong with a `setup:` block; empty when it can be used. Every word reaches a shell, so each is checked. */
export function setupProblems(setup) {
  if (setup === undefined) return [];
  if (!setup || typeof setup !== 'object' || Array.isArray(setup)) return ['setup must be a block'];
  const problems = Object.keys(setup).filter(k => !KEYS.includes(k)).map(k => `setup: unknown key '${k}'`);
  for (const key of ['home', 'accessibility', 'batteryExempt']) {
    if (setup[key] !== undefined && typeof setup[key] !== 'boolean') problems.push(`setup.${key} must be true or false`);
  }
  for (const key of ['permissions', 'disabledPackages', 'keepPackages', 'bluetooth', 'byHand']) {
    if (setup[key] !== undefined && !Array.isArray(setup[key])) problems.push(`setup.${key} must be a list`);
  }
  if (problems.length) return problems;
  for (const key of ['permissions', 'disabledPackages', 'keepPackages']) {
    for (const name of setup[key] ?? []) if (!NAME.test(name)) problems.push(`setup.${key}: bad name '${name}'`);
  }
  for (const [pkg, ops] of Object.entries(setup.appops ?? {})) {
    if (!NAME.test(pkg)) problems.push(`setup.appops: bad package '${pkg}'`);
    for (const [op, mode] of Object.entries(ops ?? {})) {
      if (!NAME.test(op) || !['allow', 'ignore', 'deny', 'default'].includes(mode)) problems.push(`setup.appops.${pkg}: bad entry '${op}: ${mode}'`);
    }
  }
  for (const [space, values] of Object.entries(setup.settings ?? {})) {
    if (!['global', 'secure', 'system'].includes(space)) problems.push(`setup.settings: unknown space '${space}'`);
    for (const [key, value] of Object.entries(values ?? {})) {
      if (!NAME.test(key) || !VALUE.test(String(value))) problems.push(`setup.settings.${space}: bad entry '${key}'`);
    }
  }
  const kept = new Set(setup.keepPackages ?? []);
  for (const pkg of setup.disabledPackages ?? []) if (kept.has(pkg)) problems.push(`setup: '${pkg}' is both kept and switched off`);
  return problems;
}

/** The connected device that has this app; null when none does. USB first: it survives a restart. */
export async function findSerial(pkg, adb) {
  const serials = (await adb(['devices'])).split('\n').slice(1)
    .map(line => line.trim().split(/\s+/)).filter(([, state]) => state === 'device').map(([serial]) => serial)
    .sort((a, b) => a.includes(':') - b.includes(':'));
  for (const serial of serials) {
    const found = await adb(['-s', serial, 'shell', 'pm', 'path', pkg]).catch(() => '');
    if (found.includes('package:')) return serial;
  }
  return null;
}

const listed = text => new Set(text.split('\n').map(line => line.trim().replace(/^package:/, '')).filter(Boolean));

/** One entry per thing the block asks for: { what, ok, fix } where fix is the ADB shell command, or a reason there is none. */
export async function inspect(device, shell) {
  const setup = device.setup ?? {};
  const own = device.package;
  const items = [];
  const add = (what, ok, fix, blocked) => items.push({ what, ok, fix, blocked });

  for (const [space, values] of Object.entries(setup.settings ?? {})) {
    const now = new Map((await shell(`settings list ${space}`)).split('\n').map(line => {
      const at = line.indexOf('=');
      return [line.slice(0, at).trim(), line.slice(at + 1).trim()];
    }));
    for (const [key, value] of Object.entries(values)) {
      add(`setting ${space} ${key} = ${value}`, now.get(key) === String(value), `settings put ${space} ${key} ${value}`);
    }
  }
  if (setup.permissions?.length) {
    const dump = await shell(`dumpsys package ${own}`);
    for (const permission of setup.permissions) {
      add(`permission ${permission}`, dump.includes(`${permission}: granted=true`), `pm grant ${own} ${permission}`);
    }
  }
  for (const [pkg, ops] of Object.entries(setup.appops ?? {})) {
    for (const [op, mode] of Object.entries(ops)) {
      const now = await shell(`cmd appops get ${pkg} ${op}`);
      add(`${pkg} ${op}: ${mode}`, new RegExp(`\\b${op}: ${mode}\\b`).test(now), `cmd appops set ${pkg} ${op} ${mode} && cmd appops write-settings`);
    }
  }
  if (setup.batteryExempt) {
    add('exempt from battery saving', (await shell('dumpsys deviceidle whitelist')).includes(`,${own},`), `dumpsys deviceidle whitelist +${own}`);
  }
  if (setup.accessibility) {
    // Added to the list, never written over it: the maker's own services are in there too.
    const now = (await shell('settings get secure enabled_accessibility_services')).trim();
    const mine = `${own}/${ACCESSIBILITY}`;
    const all = [...now.split(':').filter(entry => entry && entry !== 'null'), mine].join(':');
    add('our accessibility service is on', now.split(':').includes(mine),
      `settings put secure enabled_accessibility_services '${all}' && settings put secure accessibility_enabled 1`);
  }
  if (setup.home) {
    const now = await shell('cmd package resolve-activity --brief -a android.intent.action.MAIN -c android.intent.category.HOME');
    add('our app is the home app', now.includes(`${own}/${KIOSK_HOME}`), `cmd package set-home-activity ${own}/${KIOSK_HOME}`);
  }
  if (setup.disabledPackages?.length || setup.keepPackages?.length) {
    const installed = listed(await shell('pm list packages'));
    const off = listed(await shell('pm list packages -d'));
    // Android can delete a device's accounts when the app that owns them is switched off.
    const accounts = await shell('dumpsys account');
    const owners = new Set([...accounts.matchAll(/ComponentInfo\{([\w.]+)\//g)].map(match => match[1]));
    for (const pkg of setup.keepPackages ?? []) add(`${pkg} stays on`, installed.has(pkg) && !off.has(pkg), `pm enable ${pkg}`);
    for (const pkg of setup.disabledPackages ?? []) {
      const blocked = pkg === own ? 'it is our own app' : owners.has(pkg) ? "it owns the device's accounts" : null;
      add(`${pkg} is off`, !installed.has(pkg) || off.has(pkg), `pm disable-user --user 0 ${pkg}`, blocked);
    }
  }
  if (setup.bluetooth?.length) {
    const after = (await shell('dumpsys bluetooth_manager')).split('Bonded devices:')[1] ?? '';
    const bonded = after.split(/\n\s*\n|\nm[A-Z]/)[0];
    for (const { name } of setup.bluetooth) add(`Bluetooth '${name}' is paired`, bonded.includes(name), null, 'pairing needs a person at the device');
  }
  return items;
}

/** Checks, or puts back and checks again. True when everything that can be checked is right. */
export async function deviceSetup({ device, mode, serial }, { adb, log = console.log }) {
  const problems = setupProblems(device.setup);
  if (problems.length) throw new Error(problems.join('\n'));
  if (!device.setup) { log(`${device.id}: no setup: block in its device file`); return true; }
  const target = serial ?? await findSerial(device.package, adb);
  if (!target) throw new Error(`${device.id}: no connected device has ${device.package}`);
  const shell = command => adb(['-s', target, 'shell', command]);
  let items = await inspect(device, shell);
  if (mode === 'apply') {
    const changed = [];
    for (const item of items.filter(entry => !entry.ok && !entry.blocked)) {
      try { await shell(item.fix); changed.push(item.what); }
      catch (error) { log(`! ${item.what}: ${String(error.stderr || error.message).trim().split('\n')[0]}`); }
    }
    items = await inspect(device, shell);
    log(`${device.id}: ${changed.length} changed${changed.length ? '; restart the device once, then check again' : ''}`);
  }
  for (const item of items) log(`${item.ok ? '✓' : '✗'} ${item.what}${!item.ok && item.blocked ? ` (${item.blocked})` : ''}`);
  for (const step of device.setup.byHand ?? []) log(`• by hand: ${step}`);
  return items.every(item => item.ok);
}

export const readDevice = id => parse(readFileSync(join(devicesDir(), `${id}.yml`), 'utf8'));
export const runAdb = async args => (await run('adb', args, { timeout: 20000, maxBuffer: 32 * 1024 * 1024 })).stdout;

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const [id, mode, flag, serial] = process.argv.slice(2);
  if (!/^[a-z][a-z0-9-]*$/.test(id ?? '') || !['check', 'apply'].includes(mode) || (flag && (flag !== '--serial' || !serial))) {
    console.error('usage: device-setup.mjs <device> check|apply [--serial <adb serial>]');
    process.exit(2);
  }
  try { if (!await deviceSetup({ device: readDevice(id), mode, serial }, { adb: runAdb })) process.exitCode = 1; }
  catch (error) { console.error(`✗ ${error.message}`); process.exitCode = 1; }
}
