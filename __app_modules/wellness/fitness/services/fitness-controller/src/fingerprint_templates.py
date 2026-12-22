"""libfprint template bytes <-> NBIS samples, and the bozorth3 score over them.

A sample is (xs, ys, thetas). Serialized FpPrint is b'FP3' plus a GVariant
'(issbymsmsia{sv}v)' whose last child holds '(a(aiaiai))' for image devices.
"""
import ctypes
import glob
import os

from gi.repository import GLib

TYPE = '(issbymsmsia{sv}v)'
NBIS = 2
SCORER = os.environ.get('BZ3_SCORER', '/usr/local/lib/libbz3score.so')


def _variant(data):
    if data[:3] != b'FP3':
        raise ValueError('not a libfprint template')
    return GLib.Variant.new_from_bytes(GLib.VariantType(TYPE), GLib.Bytes.new(data[3:]), False)


def samples_of(data):
    prints = _variant(data).get_child_value(9).get_variant().get_child_value(0)
    out = []
    for i in range(prints.n_children()):
        entry = prints.get_child_value(i)
        out.append(tuple(list(entry.get_child_value(k).unpack()) for k in range(3)))
    return out


def build(driver, device_id, finger, username, samples):
    """Serialized template holding exactly these samples."""
    data = GLib.Variant('(a(aiaiai))', ([tuple(s) for s in samples],))
    out = GLib.Variant(TYPE, (NBIS, driver, device_id, False, int(finger), username, None, -2147483648, {}, data))
    return b'FP3' + out.get_data_as_bytes().get_data()


def load_store(store):
    """[(uuid, bytes, samples)] for every readable template."""
    out = []
    for path in sorted(glob.glob(os.path.join(store, '*.tpl'))):
        with open(path, 'rb') as fh:
            data = fh.read()
        out.append((os.path.splitext(os.path.basename(path))[0], data, samples_of(data)))
    return out


def load_scorer(path=SCORER):
    lib = ctypes.CDLL(path)
    ints = ctypes.POINTER(ctypes.c_int)
    lib.bz3_score.argtypes = [ctypes.c_int, ints, ints, ints, ctypes.c_int, ints, ints, ints]
    lib.bz3_score.restype = ctypes.c_int
    cache = {}

    def arrays(sample):
        key = id(sample)
        if key not in cache:
            cache[key] = (sample, len(sample[0]), [(ctypes.c_int * len(c))(*c) for c in sample])
        return cache[key][1], cache[key][2]

    def score(a, b):
        an, aa = arrays(a)
        bn, ba = arrays(b)
        return lib.bz3_score(an, *aa, bn, *ba)

    return score
