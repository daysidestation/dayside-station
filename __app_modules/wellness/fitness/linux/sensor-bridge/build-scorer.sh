#!/bin/sh
# libfprint matches fingerprints but never reports a score. Build its matcher
# (the pinned source in this package) as a small library the helper can call.
set -eu
tar xzf libfprint.tar.gz
N=libfprint-v1.94.5/libfprint/nbis
gcc -O2 -w -shared -fPIC -I"$N/include" app/src/bz3score.c "$N"/bozorth3/*.c -o libbz3score.so -lm
rm -r libfprint-v1.94.5
