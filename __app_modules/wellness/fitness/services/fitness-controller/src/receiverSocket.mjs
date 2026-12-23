import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { lstatSync, unlinkSync } from 'node:fs';
import { createConnection } from 'node:net';
import { createInterface } from 'node:readline';

// The standalone collector already includes Python. Its kernel flock releases
// when the Node process dies and closes the helper's stdin.
const lockProgram = `
import fcntl, os, stat, sys

try:
    fd = os.open(sys.argv[1], os.O_RDWR | os.O_CREAT | os.O_NOFOLLOW | os.O_NONBLOCK, 0o600)
    info = os.fstat(fd)
    if (not stat.S_ISREG(info.st_mode) or info.st_uid != os.getuid()
            or info.st_mode & 0o077 or info.st_nlink != 1 or info.st_size != 0):
        sys.exit(2)
    try:
        fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except BlockingIOError:
        sys.exit(1)
    print(f'{info.st_dev}:{info.st_ino}', flush=True)
    sys.stdin.buffer.read()
except OSError:
    sys.exit(2)
`;

function unavailable(code) {
  return Object.assign(new Error('Fitness receiver control unavailable'), code && { code });
}

const owner = info => info.uid === BigInt(process.getuid()) && info.nlink === 1n;
const inode = info => `${info.dev}:${info.ino}`;
function socketEntry(address) {
  try { return lstatSync(address, { bigint: true }); }
  catch (error) {
    if (error.code !== 'ENOENT') throw unavailable();
    return undefined;
  }
}

async function reclaimStaleSocket(address, assertCurrent) {
  const previous = socketEntry(address);
  if (!previous) return;
  if (!previous.isSocket() || !owner(previous)) throw unavailable();

  await new Promise((resolve, reject) => {
    const probe = createConnection(address);
    probe.setTimeout(750, () => probe.destroy(unavailable()));
    probe.once('connect', () => { probe.destroy(); reject(unavailable('EADDRINUSE')); });
    probe.once('error', error => {
      if (error.code === 'ECONNREFUSED') resolve();
      else reject(unavailable(error.code));
    });
  });

  assertCurrent();
  const current = socketEntry(address);
  if (!current) return;
  if (!current.isSocket() || !owner(current) || inode(current) !== inode(previous)
    || current.ctimeNs !== previous.ctimeNs) throw unavailable();
  try { unlinkSync(address); } catch { throw unavailable(); }
}

function exitedWithin(exited, timeoutMs) {
  return Promise.race([
    exited.then(() => true),
    once(AbortSignal.timeout(timeoutMs), 'abort').then(() => false),
  ]);
}

export async function withReceiverSocketStartup(address, assertRoot, operation) {
  assertRoot();
  const lockPath = address + '.lock';
  const locker = spawn('python3', ['-I', '-c', lockProgram, lockPath], { stdio: ['pipe', 'pipe', 'ignore'] });
  const lines = createInterface({ input: locker.stdout });
  const exited = new Promise(resolve => locker.once('close', resolve));
  locker.on('error', () => {});
  locker.stdin.on('error', () => {});

  try {
    const stamp = await Promise.race([
      once(lines, 'line', { signal: AbortSignal.timeout(2_000) }).then(([line]) => line, () => {
        throw unavailable();
      }),
      exited.then(code => { throw unavailable(code === 1 ? 'EADDRINUSE' : undefined); }),
    ]);
    function assertCurrent() {
      assertRoot();
      const current = socketEntry(lockPath);
      if (locker.exitCode !== null || locker.signalCode !== null || !current?.isFile() || !owner(current)
        || (current.mode & 0o077n) !== 0n || current.size !== 0n || inode(current) !== stamp) throw unavailable();
    }
    assertCurrent();
    await reclaimStaleSocket(address, assertCurrent);
    assertCurrent();
    return await operation(assertCurrent);
  } finally {
    lines.close();
    locker.stdin.end();
    if (!await exitedWithin(exited, 250)) {
      locker.kill('SIGKILL');
      if (!await exitedWithin(exited, 250)) {
        locker.stdin.destroy();
        locker.stdout.destroy();
        locker.unref();
      }
    }
  }
}
