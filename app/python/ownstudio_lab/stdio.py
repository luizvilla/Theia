# SPDX-License-Identifier: LGPL-2.1
"""Windows rush: the app's requests arrive on stdin, read while the process works.

On Windows a synchronous read pending on a pipe blocks every other call on that pipe: a DLL's C runtime start-up
(numpy's) and CreateProcess with the standard handles (g++, git) both touch the standard input, so the process
stopped at "Starting the simulator…". ``private_stdin()`` keeps the pipe for the reader alone (a duplicate) and
points the standard input, the C runtime's fd 0 and Windows' STD_INPUT_HANDLE (``os.dup2`` sets both), at NUL.
Elsewhere it returns ``sys.stdin`` unchanged.
"""
from __future__ import annotations

import io
import os
import sys


def private_stdin(stdin: io.TextIOBase | None = None) -> io.TextIOBase:
    stdin = stdin if stdin is not None else sys.stdin
    if os.name != "nt" or stdin is not sys.stdin:
        return stdin
    fd = os.dup(stdin.fileno())
    null = os.open(os.devnull, os.O_RDONLY)
    os.dup2(null, 0)
    os.close(null)
    private = io.TextIOWrapper(io.FileIO(fd, "r"), encoding=stdin.encoding or "utf-8", errors="replace")
    sys.stdin = open(os.devnull, encoding="utf-8")   # nothing else reads the pipe
    return private
