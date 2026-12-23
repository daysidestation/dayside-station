#!/usr/bin/env python3
"""Install, check and roll back a Dayside Linux package. Runs on the device as root.

  dayside-device.py check PACKAGE      report what is missing; changes nothing
  dayside-device.py install PACKAGE    verify, unpack, switch, and undo on failure
  dayside-device.py rollback           return to the previous release
  dayside-device.py status

Releases live in /opt/dayside/releases. `current` and `previous` are links.
Settings live in /etc/dayside and are never part of a package.
"""
import argparse
import glob
import hashlib
import json
import os
import platform
import re
import shutil
import subprocess
import sys
import tarfile
import tempfile
import time


class Refused(Exception):
    pass


class Host:
    def __init__(self, root='/', settle=20):
        self.root, self.settle = root, settle
        self.base = self.path('opt/dayside')
        self.etc = self.path('etc/dayside')
        self.units = self.path('etc/systemd/system')

    def path(self, *parts):
        return os.path.join(self.root, *parts)

    def systemctl(self, *args, check=True):
        result = subprocess.run(['systemctl', *args], capture_output=True, text=True)
        if check and result.returncode:
            raise Refused('systemctl %s failed: %s' % (' '.join(args), result.stderr.strip()))
        return result.stdout.strip()

    def link(self, name):
        try:
            return os.readlink(os.path.join(self.base, name))
        except FileNotFoundError:
            return None

    def point(self, name, target):
        path = os.path.join(self.base, name)
        if target is None:
            if os.path.lexists(path):
                os.unlink(path)
            return
        temp = path + '.new'
        if os.path.lexists(temp):
            os.unlink(temp)
        os.symlink(target, temp)
        os.replace(temp, path)

    def selection(self, release):
        with open(os.path.join(self.base, release, 'selection.json')) as handle:
            return json.load(handle)

    def settings(self):
        values = {}
        try:
            with open(os.path.join(self.etc, 'device.env')) as handle:
                for line in handle:
                    key, sep, value = line.strip().partition('=')
                    if sep and not key.startswith('#'):
                        values[key] = value
        except FileNotFoundError:
            pass
        return values

    # What the package needs from the machine. Drivers come with the kernel:
    # a missing one shows up here as a USB device that is not present.
    def problems(self, selection):
        found, warnings = [], []
        runtime = selection['runtime']
        if platform.machine() != runtime['arch']:
            found.append('needs a %s machine' % runtime['arch'])
        if '%d.%d' % sys.version_info[:2] != runtime['python']:
            found.append('needs Python %s, found %s' % (runtime['python'], platform.python_version()))
        try:
            node = subprocess.run(['node', '--version'], capture_output=True, text=True).stdout.strip()
        except FileNotFoundError:
            node = ''
        match = re.match(r'v(\d+)', node)
        if not match or int(match.group(1)) < runtime['node']:
            found.append('needs Node %s or later, found %s' % (runtime['node'], node or 'none'))
        missing = [name for name in selection['packages'] if subprocess.run(
            ['dpkg-query', '-W', '-f=${Status}', name], capture_output=True, text=True
        ).stdout != 'install ok installed']
        if missing:
            found.append('missing packages. Run: apt-get install ' + ' '.join(missing))
        for name in sorted({'device.env', *selection['needs'], *selection['links'].values()}):
            if not os.path.exists(os.path.join(self.etc, name)):
                found.append('missing settings: ' + os.path.join(self.etc, name))
        user = self.settings().get('DESKTOP_USER', '')
        if not re.fullmatch(r'[a-z_][a-z0-9_-]*', user):
            found.append('device.env needs DESKTOP_USER')
        present = set()
        for path in glob.glob(self.path('sys/bus/usb/devices/*/idVendor')):
            with open(path) as vendor, open(path[:-len('idVendor')] + 'idProduct') as product:
                present.add(vendor.read().strip() + ':' + product.read().strip())
        for usb in selection['usb']:
            if usb not in present:
                warnings.append('USB device %s is not plugged in' % usb)
        return found, warnings

    def render(self, release):
        user = self.settings()['DESKTOP_USER']
        import pwd
        uid = str(pwd.getpwnam(user).pw_uid)
        home = pwd.getpwnam(user).pw_dir
        out = {}
        for unit in self.selection(release)['units']:
            with open(os.path.join(self.base, release, 'units', unit)) as handle:
                text = handle.read()
            for key, value in (('@RELEASE@', os.path.join(self.base, 'current')), ('@DESKTOP_USER@', user),
                               ('@DESKTOP_UID@', uid), ('@DESKTOP_HOME@', home)):
                text = text.replace(key, value)
            out[unit] = text
        return out

    def activate(self, release):
        """Run exactly this release's units. None means run nothing."""
        old = self.link('current')
        before = self.selection(old)['units'] if old else []
        rendered = self.render(release) if release else {}
        for unit in before:
            self.systemctl('stop', unit, check=False)
            if unit not in rendered:
                self.systemctl('disable', unit, check=False)
                path = os.path.join(self.units, unit)
                if os.path.exists(path):
                    os.unlink(path)
        self.point('current', release)
        os.makedirs(self.units, exist_ok=True)
        for unit, text in rendered.items():
            with open(os.path.join(self.units, unit), 'w') as handle:
                handle.write(text)
        self.systemctl('daemon-reload')
        for unit in rendered:
            self.systemctl('reset-failed', unit, check=False)
            self.systemctl('enable', unit)
            self.systemctl('restart', unit)
        time.sleep(self.settle)
        bad = [unit for unit in rendered
               if self.systemctl('is-active', unit, check=False) != 'active'
               or self.systemctl('show', '-p', 'NRestarts', '--value', unit, check=False) not in ('', '0')]
        if bad:
            raise Refused('did not stay running: ' + ', '.join(bad))

    def switch(self, release):
        old = self.link('current')
        try:
            self.activate(release)
        except Exception as error:
            try:
                self.activate(old)
            except Exception as second:
                raise Refused('%s. Going back also failed: %s' % (error, second))
            raise Refused('%s. Went back to %s' % (error, old or 'nothing installed'))
        if old != release:
            self.point('previous', old)

    def install(self, package):
        with open(package, 'rb') as handle:
            digest = hashlib.sha256(handle.read()).hexdigest()
        selection = read_selection(package)
        found, warnings = self.problems(selection)
        if found:
            raise Refused('\n  '.join(['this machine is not ready:', *found]))
        release = 'releases/' + digest[:16]
        target = os.path.join(self.base, release)
        if not os.path.isdir(target):
            os.makedirs(os.path.join(self.base, 'releases'), exist_ok=True)
            stage = tempfile.mkdtemp(prefix='.stage-', dir=os.path.join(self.base, 'releases'))
            try:
                with tarfile.open(package) as archive:
                    archive.extractall(stage, filter='data')
                verify(stage, selection)
                for script in selection['prepare']:
                    path = os.path.join(stage, script)
                    result = subprocess.run(['sh', path], cwd=os.path.dirname(path), capture_output=True, text=True)
                    if result.returncode:
                        raise Refused('%s failed: %s' % (script, result.stderr.strip()[-600:]))
                for inside, name in selection['links'].items():
                    os.symlink(os.path.join(self.etc, name), os.path.join(stage, inside))
                os.chmod(stage, 0o755)
                os.rename(stage, target)
            except BaseException:
                shutil.rmtree(stage, ignore_errors=True)
                raise
        self.switch(release)
        return release, warnings

    def rollback(self):
        previous = self.link('previous')
        if not previous:
            raise Refused('no previous release')
        self.switch(previous)
        return previous


def read_selection(package):
    with tarfile.open(package) as archive:
        for name in ('./selection.json', 'selection.json'):
            try:
                return json.load(archive.extractfile(name))
            except KeyError:
                continue
    raise Refused('not a Dayside Linux package')


def verify(directory, selection):
    found = set()
    for folder, _, names in os.walk(directory):
        for name in names:
            path = os.path.join(folder, name)
            relative = os.path.relpath(path, directory)
            if relative == 'selection.json':
                continue
            found.add(relative)
            with open(path, 'rb') as handle:
                if hashlib.sha256(handle.read()).hexdigest() != selection['files'].get(relative):
                    raise Refused('damaged package: ' + relative)
    if found != set(selection['files']):
        raise Refused('damaged package: files are missing')


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('command', choices=['check', 'install', 'rollback', 'status'])
    parser.add_argument('package', nargs='?')
    parser.add_argument('--root', default='/', help=argparse.SUPPRESS)
    parser.add_argument('--settle', type=float, default=20, help='seconds to watch services after a switch')
    args = parser.parse_args(argv)
    host = Host(args.root, args.settle)
    try:
        if args.command in ('check', 'install') and not args.package:
            raise Refused('name the package')
        if args.command == 'check':
            found, warnings = host.problems(read_selection(args.package))
            for line in found:
                print('FIX   ' + line)
            for line in warnings:
                print('NOTE  ' + line)
            print('ready' if not found else 'not ready')
            return 1 if found else 0
        if args.command == 'install':
            release, warnings = host.install(args.package)
            for line in warnings:
                print('NOTE  ' + line)
            print('running ' + release)
        elif args.command == 'rollback':
            print('running ' + host.rollback())
        else:
            current = host.link('current')
            print('current  %s\nprevious %s' % (current, host.link('previous')))
            for unit in host.selection(current)['units'] if current else []:
                print('%-34s %s' % (unit, host.systemctl('is-active', unit, check=False)))
        return 0
    except Refused as error:
        print('refused: %s' % error, file=sys.stderr)
        return 1


if __name__ == '__main__':
    sys.exit(main())
