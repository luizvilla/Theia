# SPDX-License-Identifier: LGPL-2.1
"""A fake SCPI instrument for tests and demonstrations (W5, #91): a load, a source or a meter that
answers SCPI over a socket or a pseudo-terminal (a serial port), and keeps every line it was sent.

    load = FakeScpi("electronic-load").serve()          # a socket on 127.0.0.1, any free port
    load.address                                         # "127.0.0.1:41723", for the node's driver
    load.lines                                           # ["*IDN?", "CURR 2", "*OPC?", "SYST:ERR?"]

    python -m ownstudio_lab.fake_instruments electronic-load 5025 lines.txt     # for a window test

It accepts what instrument_parts.json sends, plus the IEEE 488.2 queries; anything else is an
error that SYST:ERR? reports, as a real instrument does.
"""
from __future__ import annotations

import os
import re
import socket
import sys
import threading

IDN = {"electronic-load": "OwnTech,FAKE-LOAD,0,1.0", "dc-source": "OwnTech,FAKE-SOURCE,0,1.0",
       "multimeter": "OwnTech,FAKE-METER,0,1.0"}


class FakeScpi:
    def __init__(self, part, voltage=12.0, current=0.0):
        self.part = part
        self.state = {"VOLT": voltage, "CURR": current}
        self.measured = {"VOLT": voltage, "CURR": current}
        self.lines, self.errors = [], []
        self.address = None
        self.log_path = None                    # each line also appended there (a window test reads it)
        self._stop = threading.Event()
        self._threads = []

    # -- what it answers --------------------------------------------------------------------
    def answer(self, line):
        """The answer to one line, or None for a command."""
        self.lines.append(line)
        if self.log_path:
            with open(self.log_path, "a") as log:
                log.write(line + "\n")
        command = line.strip().upper()
        if command == "*IDN?":
            return IDN.get(self.part, "OwnTech,FAKE,0,1.0")
        if command == "*OPC?":
            return "1"
        if command == "SYST:ERR?":
            return self.errors.pop(0) if self.errors else '0,"No error"'
        m = re.fullmatch(r"(VOLT|CURR) ([-+0-9.eE]+)", command)
        if m and not (self.part == "multimeter" or (self.part == "electronic-load" and m[1] == "VOLT")):
            self.state[m[1]] = float(m[2])
            self.measured[m[1]] = float(m[2])     # a load draws what it is set to
            return None
        m = re.fullmatch(r"(VOLT|CURR)\?", command)
        if m:
            return f"{self.state[m[1]]:g}"
        m = re.fullmatch(r"MEAS:(VOLT|CURR)(:DC)?\?", command)
        if m:
            return f"{self.measured[m[1]]:g}"
        self.errors.append(f'-113,"Undefined header; {line.strip()}"')
        return None

    # -- links ------------------------------------------------------------------------------
    def serve(self, host="127.0.0.1", port=0):
        """Answers on a socket; returns itself, its address set."""
        server = socket.create_server((host, port))
        server.settimeout(0.2)
        self.address = f"{host}:{server.getsockname()[1]}"

        def accept():
            while not self._stop.is_set():
                try:
                    conn, _ = server.accept()
                except socket.timeout:
                    continue
                threading.Thread(target=self._talk, args=(conn.makefile("rwb", buffering=0),), daemon=True).start()
            server.close()
        self._start(accept)
        return self

    def serve_serial(self):
        """Answers on a pseudo-terminal, as a serial port would; returns itself, its device as address."""
        import tty
        controller, device = os.openpty()
        tty.setraw(device)
        self.address = os.ttyname(device)
        self._device = device                   # kept open so the port stays

        def talk():
            stream = os.fdopen(controller, "r+b", buffering=0)
            self._talk(stream)
        self._start(talk)
        return self

    def _talk(self, stream):
        buffer = b""
        while not self._stop.is_set():
            try:
                chunk = stream.read(1) if not hasattr(stream, "recv") else stream.recv(1)
            except OSError:
                return
            if not chunk:
                return
            buffer += chunk
            if chunk == b"\n":
                reply = self.answer(buffer.decode(errors="replace").strip())
                buffer = b""
                if reply is not None:
                    stream.write(reply.encode() + b"\n")

    def _start(self, run):
        thread = threading.Thread(target=run, daemon=True)
        thread.start()
        self._threads.append(thread)

    def close(self):
        self._stop.set()


if __name__ == "__main__":
    part = sys.argv[1] if len(sys.argv) > 1 else "electronic-load"
    fake = FakeScpi(part)
    fake.log_path = sys.argv[3] if len(sys.argv) > 3 else None
    fake.serve(port=int(sys.argv[2]) if len(sys.argv) > 2 else 5025)
    print(f"fake {part} at {fake.address}", flush=True)
    threading.Event().wait()
