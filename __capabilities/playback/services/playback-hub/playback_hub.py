#!/usr/bin/env python3
"""The speaker hub.

  playback_hub.py run                              the hub itself
  playback_hub.py cmd <action> <target> [content]  ask the running hub; prints its answer as JSON
  playback_hub.py alert <severity> <kind> <message>
  playback_hub.py repair <slot> [adapter] [why]    pair a speaker again whose pairing was lost
  playback_hub.py fallback <slot> <session>        used by wind_down.lua
"""
import argparse
import json
import os
from pathlib import Path
import sys

from hub import program


def yes_or_no(value):
    return {'yes': True, 'true': True, 'no': False, 'false': False}.get(value)


def arguments():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('--base', default=os.environ.get('PLAYBACK_HUB_DIR') or Path.home() / 'playback-hub')
    does = parser.add_subparsers(dest='does', required=True)
    does.add_parser('run')
    command = does.add_parser('cmd')
    for name in ('action', 'target'):
        command.add_argument(name)
    command.add_argument('content', nargs='?', default='')
    for name in ('volume', 'duration', 'start', 'dispatch-id', 'repeat', 'start-seconds', 'resume'):
        command.add_argument(f'--{name}')
    for name in ('shuffle', 'link'):
        command.add_argument(f'--{name}', type=yes_or_no)
    for name, words in (('alert', ('severity', 'kind', 'message')), ('fallback', ('slot', 'session'))):
        which = does.add_parser(name)
        for word in words:
            which.add_argument(word)
    repair = does.add_parser('repair')
    repair.add_argument('slot')
    repair.add_argument('adapter', nargs='?', default='')
    repair.add_argument('why', nargs='?', default='requested')
    return parser.parse_args()


def main():
    words = {key: value for key, value in vars(arguments()).items() if value is not None}
    base, does = Path(words.pop('base')), words.pop('does')
    if does == 'run':
        return program.Hub(base).run()
    try:
        answer = program.ask(base, ask='command' if does == 'cmd' else does, **words)
    except (OSError, ValueError) as problem:
        print(f'the hub is not answering: {problem}', file=sys.stderr)
        return 1
    if not answer.get('ok'):
        print(answer.get('error') or 'it did not work', file=sys.stderr)
        return 1
    if does == 'cmd':
        print(json.dumps(answer))
    return 0


if __name__ == '__main__':
    sys.exit(main())
