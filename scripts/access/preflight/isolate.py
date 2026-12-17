"""Run only the synthetic backend with outbound connections and datagrams denied."""
import ctypes
import errno
import os
import sys

seccomp = ctypes.CDLL("libseccomp.so.2")
seccomp.seccomp_init.restype = ctypes.c_void_p
context = ctypes.c_void_p(seccomp.seccomp_init(0x7fff0000))  # SCMP_ACT_ALLOW
if not context:
    raise RuntimeError("seccomp unavailable")
for name in ["connect", "sendto", "sendmsg", "sendmmsg", "io_uring_setup"]:
    number = seccomp.seccomp_syscall_resolve_name(name.encode())
    if number == -1 or seccomp.seccomp_rule_add(context, 0x50000 | errno.EPERM, number, 0):
        raise RuntimeError(name)
if seccomp.seccomp_load(context):
    raise RuntimeError("seccomp installation failed")
os.execvp("node", ["node", "--require", sys.argv[1], "__backend/index.js"])
