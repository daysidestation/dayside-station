#!/usr/bin/env python3
"""Lets this machine's own account install a signed Dayside package. Runs as root.

  dayside-update.py setup KEY.pem      once, over SSH: keep this program and the public key, and start it
  dayside-update.py serve              what the service runs

It answers on a local socket that only root and the device account can open, and takes three actions: `check`, `install`
and `back`. Each call is one line of JSON, for `install` followed by the package, and gets one line back.

`install` needs `statement`, the exact text that was signed: {"target", "digest", "size", "builtAt"}, and its
`signature` (ECDSA P-256 with SHA-256, base64). A package for another machine, or older than the one that runs, is
refused. The installer inside the signed package does the work. Then the page has to come up and the station has to
be reached, or the machine goes back to the release it had.
"""
import argparse
import base64
import hashlib
import json
import os
import pwd
import re
import shutil
import socket
import subprocess
import sys
import tarfile
import tempfile
import threading
import time

MOST_BYTES = 2_000_000_000
UNIT = """[Unit]
Description=Dayside signed updates
After=network.target

[Service]
ExecStart=/usr/bin/python3 /opt/dayside/host/dayside-update.py serve
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
"""


class Refused(Exception):
    pass


class Updates:
    def __init__(self, root='/', wait=300, pause=5, every=2):
        self.base = os.path.join(root, 'opt/dayside')
        self.key = os.path.join(root, 'etc/dayside/update-key.pem')
        self.terminal = os.path.join(root, 'run/dayside-kiosk/control.sock')
        self.file = os.path.join(self.base, 'update.json')
        self.wait, self.pause, self.every = wait, pause, every
        self.busy = threading.Lock()

    # Kept on disk, so a restart in the middle still ends with a working release.
    def state(self):
        try:
            with open(self.file) as handle:
                return json.load(handle)
        except (FileNotFoundError, ValueError):
            return {'built': {}, 'last': None}

    def keep(self, **changes):
        state = {**self.state(), **changes}
        with open(self.file + '.new', 'w') as handle:
            json.dump(state, handle)
            handle.flush()
            os.fsync(handle.fileno())
        os.replace(self.file + '.new', self.file)

    def link(self, name):
        try:
            return os.readlink(os.path.join(self.base, name))
        except FileNotFoundError:
            return None

    def target(self):
        with open(os.path.join(self.base, 'current/selection.json')) as handle:
            return json.load(handle)['target']['id']

    def signed(self, statement, signature):
        with tempfile.TemporaryDirectory() as folder:
            paths = [os.path.join(folder, name) for name in ('statement', 'signature')]
            for path, data in zip(paths, (statement.encode(), base64.b64decode(signature, validate=True))):
                with open(path, 'wb') as handle:
                    handle.write(data)
            return subprocess.run(['openssl', 'dgst', '-sha256', '-verify', self.key, '-signature', paths[1], paths[0]],
                                  capture_output=True).returncode == 0

    def accept(self, call):
        """What was signed, when this machine may install it. Nothing in it is read before the signature is right."""
        statement, signature = call.get('statement'), call.get('signature')
        try:
            good = isinstance(statement, str) and isinstance(signature, str) and self.signed(statement, signature)
        except ValueError:
            good = False
        if not good:
            raise Refused('the package is not signed with the key this machine knows')
        said = json.loads(statement)
        if said['target'] != self.target():
            raise Refused('the package is for %s, and this is %s' % (said['target'], self.target()))
        if not re.fullmatch('[0-9a-f]{64}', said['digest']) or not 0 < said['size'] <= MOST_BYTES:
            raise Refused('the signed description makes no sense')
        if said['builtAt'] < self.state()['built'].get(self.link('current'), 0):
            raise Refused('the package is older than the one that runs')
        return said

    def receive(self, stream, said, path):
        digest, left = hashlib.sha256(), said['size']
        with open(path, 'wb') as handle:
            while left:
                part = stream.read(min(left, 1 << 20))
                if not part:
                    raise Refused('the package stopped halfway')
                digest.update(part)
                handle.write(part)
                left -= len(part)
        if digest.hexdigest() != said['digest']:
            raise Refused('the package is not the one that was signed')

    def installer(self, path, *args):
        result = subprocess.run([sys.executable, path, *args], capture_output=True, text=True)
        if result.returncode:
            raise Refused((result.stderr.strip() or result.stdout.strip())[-800:] or 'the installer failed')

    def install(self, call, stream):
        said = self.accept(call)
        folder = tempfile.mkdtemp(prefix='.update-', dir=self.base)
        try:
            package, program = os.path.join(folder, 'device.tar'), os.path.join(folder, 'dayside-device.py')
            self.receive(stream, said, package)
            with tarfile.open(package) as archive:
                inside = next((m for m in archive if m.isfile() and os.path.normpath(m.name) == 'dayside-device.py'), None)
                if not inside:
                    raise Refused('the package has no installer')
                with open(program, 'wb') as handle:
                    shutil.copyfileobj(archive.extractfile(inside), handle)
            self.installer(program, 'check', package)
        except BaseException:
            shutil.rmtree(folder, ignore_errors=True)
            raise
        release = 'releases/' + said['digest'][:16]

        def work(before):
            try:
                # The caller is stopped by the switch, so let it pass on its answer first.
                time.sleep(self.pause)
                self.installer(program, 'install', package)
                self.keep(built={**self.state()['built'], release: said['builtAt']})
                if release == before[0]:
                    self.keep(last={'state': 'running', 'release': release, 'at': time.time()})
                else:
                    self.prove(release, before)
            except Exception as error:
                self.keep(last={'state': 'refused', 'release': release, 'error': str(error), 'at': time.time()})
            finally:
                shutil.rmtree(folder, ignore_errors=True)
        try:
            self.start(release, work)
        except Refused:
            shutil.rmtree(folder, ignore_errors=True)
            raise
        return release

    def reached(self, since):
        """Whether the page works and the station has answered it since then."""
        try:
            with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as call:
                call.settimeout(5)
                call.connect(self.terminal)
                call.sendall(b'GET /status HTTP/1.1\r\nHost: dayside\r\nConnection: close\r\n\r\n')
                answer = b''.join(iter(lambda: call.recv(65536), b''))
            status = json.loads(re.search(rb'\{.*\}', answer, re.S).group())
            return status.get('healthy') is True and (status.get('reportedAt') or 0) / 1000 > since
        except (OSError, ValueError, AttributeError):
            return False

    def prove(self, release, before):
        since = time.time()
        self.keep(last={'state': 'trying', 'release': release, 'before': before, 'at': since})
        while time.time() - since < self.wait:
            if self.reached(since):
                return self.keep(last={'state': 'running', 'release': release, 'at': time.time()})
            time.sleep(self.every)
        error = 'the page did not come up, or the station was not reached'
        if before[0]:
            self.installer(os.path.join(self.base, 'current/dayside-device.py'), 'rollback')
            self.previous(before[1])
            error += '. Went back'
        self.keep(last={'state': 'refused', 'release': release, 'error': error, 'at': time.time()})

    def previous(self, release):
        """The release before the one that runs. The one that just failed must not be it."""
        path = os.path.join(self.base, 'previous')
        if os.path.lexists(path):
            os.unlink(path)
        if release:
            os.symlink(release, path)

    def back(self):
        release = self.link('previous')
        if not release:
            raise Refused('no previous release')

        def work(_before):
            try:
                time.sleep(self.pause)
                self.installer(os.path.join(self.base, 'current/dayside-device.py'), 'rollback')
                self.keep(last={'state': 'running', 'release': release, 'at': time.time()})
            except Exception as error:
                self.keep(last={'state': 'refused', 'release': release, 'error': str(error), 'at': time.time()})
        self.start(release, work)
        return release

    def resume(self):
        """After a restart: a release on trial still has to prove itself."""
        last = self.state()['last'] or {}
        if last.get('state') not in ('installing', 'trying'):
            return
        if self.link('current') == last['release'] != last['before'][0]:
            self.start(last['release'], lambda before: self.prove(last['release'], before), last['before'])
        else:
            self.keep(last={'state': 'refused', 'release': last['release'], 'error': 'the machine restarted in the middle', 'at': time.time()})

    def start(self, release, work, before=None):
        if not self.busy.acquire(blocking=False):
            raise Refused('an update is going on')
        before = before or [self.link('current'), self.link('previous')]
        # Before the caller hears yes, so it never takes an older result for this one.
        self.keep(last={'state': 'installing', 'release': release, 'before': before, 'at': time.time()})

        def run():
            try:
                work(before)
            finally:
                self.busy.release()
        threading.Thread(target=run, daemon=True).start()

    def view(self):
        last = self.state()['last']
        return {'current': os.path.basename(self.link('current') or '') or None, 'previous': os.path.basename(self.link('previous') or '') or None,
                'last': last and {**{k: v for k, v in last.items() if k in ('state', 'error')}, 'release': os.path.basename(last['release']),
                                  'at': int(last['at'] * 1000)}}

    def answer(self, stream):
        try:
            call = json.loads(stream.readline(65536))
            action = call.get('action')
            if action == 'check':
                return {'ok': True, **self.view()}
            if action not in ('install', 'back'):
                raise Refused('unknown action')
            if self.busy.locked():
                raise Refused('an update is going on')
            release = self.back() if action == 'back' else self.install(call, stream)
            return {'ok': True, 'release': os.path.basename(release)}
        except Refused as error:
            return {'ok': False, 'error': str(error)}
        except Exception as error:
            return {'ok': False, 'error': 'could not do that: %s' % error}


def serve(updates, path, user):
    if os.path.lexists(path):
        os.unlink(path)
    with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as server:
        before = os.umask(0o177)
        server.bind(path)
        os.umask(before)
        if user:
            os.chown(path, pwd.getpwnam(user).pw_uid, -1)
        server.listen(4)
        updates.resume()
        while True:
            call, _ = server.accept()

            def talk(call=call):
                with call:
                    call.settimeout(60)
                    try:
                        with call.makefile('rb') as stream:
                            call.sendall(json.dumps(updates.answer(stream)).encode() + b'\n')
                            # Closing while a refused package still arrives would cut the line, and lose the reason.
                            call.shutdown(socket.SHUT_WR)
                            call.settimeout(10)
                            while stream.read1(1 << 20):
                                pass
                    except OSError:
                        pass
            threading.Thread(target=talk, daemon=True).start()


def device_user(root):
    with open(os.path.join(root, 'etc/dayside/device.env')) as handle:
        return next(line.strip().partition('=')[2] for line in handle if line.startswith('DEVICE_USER='))


def setup(key):
    if subprocess.run(['openssl', 'pkey', '-pubin', '-in', key, '-noout'], capture_output=True).returncode:
        raise Refused('that is not a public key')
    os.makedirs('/opt/dayside/host', exist_ok=True)
    for source, to, mode in ((os.path.abspath(__file__), '/opt/dayside/host/dayside-update.py', 0o755), (key, '/etc/dayside/update-key.pem', 0o644)):
        if os.path.abspath(source) != to:
            shutil.copyfile(source, to)
        os.chown(to, 0, 0)
        os.chmod(to, mode)
    with open('/etc/systemd/system/dayside-update.service', 'w') as handle:
        handle.write(UNIT)
    for args in (['daemon-reload'], ['enable', 'dayside-update.service'], ['restart', 'dayside-update.service']):
        subprocess.run(['systemctl', *args], check=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('command', choices=['setup', 'serve'])
    parser.add_argument('key', nargs='?')
    parser.add_argument('--root', default='/', help=argparse.SUPPRESS)
    parser.add_argument('--socket', default='/run/dayside-update.sock', help=argparse.SUPPRESS)
    for name, value in (('wait', 300), ('pause', 5), ('every', 2)):
        parser.add_argument('--' + name, type=float, default=value, help=argparse.SUPPRESS)
    args = parser.parse_args()
    if args.command == 'serve':
        return serve(Updates(args.root, args.wait, args.pause, args.every), args.socket, device_user('/') if args.root == '/' else None)
    try:
        if not args.key:
            raise Refused('name the public key')
        setup(args.key)
        print('ready')
    except Refused as error:
        sys.exit('refused: %s' % error)


if __name__ == '__main__':
    main()
