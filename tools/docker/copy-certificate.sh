#!/bin/sh
# copy_certificate <from> <to> <user>: a private copy of a certificate and its key.
# Both are complete before either is replaced, and a failed copy leaves the last good one.
copy_certificate() (
    umask 077
    mkdir -p "$2" && chown "$3" "$2" || exit 1
    for file in fullchain.pem privkey.pem; do
        cp -L "$1/$file" "$2/$file.new" && chown "$3" "$2/$file.new" && chmod 400 "$2/$file.new" || exit 1
    done
    mv -f "$2/fullchain.pem.new" "$2/fullchain.pem" && mv -f "$2/privkey.pem.new" "$2/privkey.pem"
)
