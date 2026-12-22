#!/usr/bin/env python3
"""Checks the password of the user who runs this, through PAM (so whatever the computer uses: local password,
directory account, and a fingerprint reader where PAM is set up for one). The password comes on stdin and is never
written anywhere. Exit code 0 = accepted, 1 = refused, 2 = PAM could not be used."""
import ctypes, ctypes.util, getpass, os, sys
from ctypes import CFUNCTYPE, POINTER, Structure, c_char_p, c_int, c_void_p, byref, sizeof


class Msg(Structure):
    _fields_ = [("style", c_int), ("msg", c_char_p)]


class Resp(Structure):
    _fields_ = [("resp", c_void_p), ("retcode", c_int)]


CONV = CFUNCTYPE(c_int, c_int, POINTER(POINTER(Msg)), POINTER(POINTER(Resp)), c_void_p)


class Conv(Structure):
    _fields_ = [("conv", CONV), ("appdata", c_void_p)]


def main():
    password = sys.stdin.buffer.readline().rstrip(b"\r\n")
    try:
        pam = ctypes.CDLL(ctypes.util.find_library("pam"))
        libc = ctypes.CDLL(ctypes.util.find_library("c"))
    except Exception:
        return 2
    libc.calloc.restype = c_void_p
    libc.calloc.argtypes = [ctypes.c_size_t, ctypes.c_size_t]
    libc.strdup.restype = c_void_p
    libc.strdup.argtypes = [c_char_p]

    def conv(n, msgs, resps, _):
        arr = libc.calloc(n, sizeof(Resp))
        resps[0] = ctypes.cast(arr, POINTER(Resp))
        for i in range(n):
            if msgs[i].contents.style in (1, 2):  # PAM_PROMPT_ECHO_OFF / ECHO_ON
                resps[0][i].resp = libc.strdup(password)
        return 0

    cb = CONV(conv)
    handle = c_void_p()
    service = next((s for s in ("witmesh", "sudo", "login", "su") if os.path.exists("/etc/pam.d/" + s)), "login")
    pam.pam_start.argtypes = [c_char_p, c_char_p, POINTER(Conv), POINTER(c_void_p)]
    if pam.pam_start(service.encode(), getpass.getuser().encode(), byref(Conv(cb, None)), byref(handle)) != 0:
        return 2
    pam.pam_authenticate.argtypes = [c_void_p, c_int]
    pam.pam_end.argtypes = [c_void_p, c_int]
    rc = pam.pam_authenticate(handle, 0)
    pam.pam_end(handle, rc)
    return 0 if rc == 0 else 1


if __name__ == "__main__":
    sys.exit(main())
