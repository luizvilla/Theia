# SPDX-License-Identifier: LGPL-2.1
"""Instruments on the Lab canvas and their drivers (slice 3a, W5, #91).

A DC source, an electronic load or a multimeter on the canvas is an instrument. Its name is the
one a sequence's instrument block shows: the part's label, "on <port>" when it is wired to a port
of the board ("Electronic load on LOW1"), numbered when two would read the same.

A node may carry a driver (setup.yaml, ``driver:`` on the node, set in its Inspector):

    driver: {kind: scpi, address: "192.168.1.40:5025"}      # SCPI over the network (raw socket)
    driver: {kind: scpi, address: "/dev/ttyUSB0@9600"}      # SCPI over a serial port
    driver: {kind: python, file: ownstudio/drivers/my_load.py, address: "..."}

A ``python`` driver is a file of the setup with a class ``Driver(address)`` offering
``identify()``, ``set(setting, value)``, ``read(quantity)`` and ``close()``, as ScpiDriver does.
Without a driver the person is asked (W4). Talking to instruments needs nothing beyond the shipped
Python (a socket, pyserial): USBTMC and VISA are for later.

Two things a driver never does (Q220: through slice 5 the bench guards the power): switch an
output or an input on or off, and change a source's current limit. A source's limit is always
asked of the person.
"""
from __future__ import annotations

import importlib.util
import json
import pathlib
import re
import socket
import time

PARTS = json.loads((pathlib.Path(__file__).with_name("instrument_parts.json")).read_text())
"""Each instrument part: its label, what a sequence sets and reads (with units) and the SCPI for it."""

DEFAULT_PORT = 5025         # the SCPI raw socket port most bench instruments listen on
DEFAULT_BAUD = 9600
TIMEOUT_S = 2.0


class InstrumentError(Exception):
    pass


def canvas_instruments(setup: dict) -> dict:
    """The setup canvas's instruments by the name a sequence reads, in the canvas's order."""
    canvas = setup.get("canvas") or {}
    nodes = canvas.get("nodes") or []
    parts = {n.get("id"): n.get("part") for n in nodes}
    board_ids = {n.get("id") for n in nodes if n.get("part") == setup.get("board")}
    ports = {}
    for wire in canvas.get("wires") or []:
        ends = [wire.get("from") or {}, wire.get("to") or {}]
        for mine, other in (ends, ends[::-1]):
            if mine.get("node") in parts and other.get("node") in board_ids:
                ports.setdefault(mine.get("node"), other.get("port"))
    named, seen = {}, {}
    for node in nodes:
        part = PARTS.get(node.get("part"))
        if part is None:
            continue
        base = part["label"] + (f" on {ports[node['id']]}" if node.get("id") in ports else "")
        seen[base] = seen.get(base, 0) + 1
        name = base if seen[base] == 1 else f"{base} {seen[base]}"
        named[name] = {"node": node.get("id"), "part": node.get("part"), "settings": part["settings"],
                       "reads": part["reads"], "asked": part.get("asked", []), "driver": node.get("driver")}
    return named


# ---- links ----------------------------------------------------------------------------------

class SocketLink:
    """SCPI over the network: a raw socket, one line per command."""

    def __init__(self, host, port):
        self.where = f"{host}:{port}"
        try:
            self.sock = socket.create_connection((host, port), timeout=TIMEOUT_S)
        except OSError as err:
            raise InstrumentError(f"nothing answered at {self.where} ({err.strerror or err})") from err
        self.buffer = b""

    def write(self, line):
        self.sock.sendall(line.encode() + b"\n")

    def readline(self):
        while b"\n" not in self.buffer:
            try:
                chunk = self.sock.recv(4096)
            except socket.timeout as err:
                raise InstrumentError(f"no answer from {self.where} within {TIMEOUT_S:g} s") from err
            if not chunk:
                raise InstrumentError(f"{self.where} closed the connection")
            self.buffer += chunk
        line, _, self.buffer = self.buffer.partition(b"\n")
        return line.decode(errors="replace").strip()

    def close(self):
        self.sock.close()


class SerialLink:
    """SCPI over a serial or USB-serial port."""

    def __init__(self, device, baud):
        import serial
        self.where = device
        try:
            self.port = serial.Serial(device, baud, timeout=TIMEOUT_S)
        except (OSError, serial.SerialException) as err:
            raise InstrumentError(f"cannot open {device} ({err})") from err

    def write(self, line):
        self.port.write(line.encode() + b"\n")

    def readline(self):
        line = self.port.readline()
        if not line.endswith(b"\n"):
            raise InstrumentError(f"no answer from {self.where} within {TIMEOUT_S:g} s")
        return line.decode(errors="replace").strip()

    def close(self):
        self.port.close()


def open_link(address: str):
    """"host[:port]" is the network; "/dev/…" or "COMn", with "@baud", a serial port."""
    address = (address or "").strip()
    if not address:
        raise InstrumentError("no address: type the instrument's address in its Inspector")
    serial = re.fullmatch(r"(/dev/[^\s@]+|COM\d+)(?:@(\d+))?", address)
    if serial:
        return SerialLink(serial[1], int(serial[2] or DEFAULT_BAUD))
    network = re.fullmatch(r"\[?([\w.\-:]+?)\]?(?::(\d+))?", address)
    if network:
        return SocketLink(network[1], int(network[2] or DEFAULT_PORT))
    raise InstrumentError(f"{address} is not an address: type host:port (192.168.1.40:5025) or a serial port (/dev/ttyUSB0@9600)")


# ---- drivers --------------------------------------------------------------------------------

class ScpiDriver:
    """The SCPI commands of instrument_parts.json, over a link. Each setting waits for *OPC?."""

    def __init__(self, part: str, address: str):
        self.part = PARTS[part]
        self.link = open_link(address)

    def query(self, command):
        self.link.write(command)
        return self.link.readline()

    def identify(self) -> str:
        return self.query("*IDN?")

    def set(self, setting, value):
        command = self.part["scpi"]["set"].get(setting)
        if command is None:
            raise InstrumentError(f"a {self.part['label']} has no {setting} to set")
        self.link.write(command.format(value=f"{float(value):g}"))
        if self.query("*OPC?") != "1":
            raise InstrumentError(f"the instrument did not finish setting its {setting}")
        error = self.query("SYST:ERR?")
        if not re.match(r"^\+?0\b", error):
            raise InstrumentError(f"the instrument refused {command.format(value=f'{float(value):g}')}: {error}")

    def read(self, quantity) -> float:
        command = self.part["scpi"]["read"].get(quantity)
        if command is None:
            raise InstrumentError(f"a {self.part['label']} does not read {quantity}")
        answer = self.query(command)
        try:
            return float(answer)
        except ValueError as err:
            raise InstrumentError(f"{command} answered {answer!r}, not a number") from err

    def close(self):
        self.link.close()


def open_driver(mission: pathlib.Path, instrument: dict):
    """The instrument's driver, opened; None when it has none (the person is asked)."""
    config = instrument.get("driver") or {}
    kind = config.get("kind", "none")
    if kind in ("", "none"):
        return None
    if kind == "scpi":
        return ScpiDriver(instrument["part"], config.get("address", ""))
    if kind == "python":
        path = pathlib.Path(mission) / (config.get("file") or "")
        if not path.is_file():
            raise InstrumentError(f"its driver file {config.get('file')} is not in the setup")
        spec = importlib.util.spec_from_file_location(f"ownstudio_driver_{path.stem}", path)
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        if not hasattr(module, "Driver"):
            raise InstrumentError(f"{config.get('file')} has no class Driver(address)")
        return module.Driver(config.get("address", ""))
    raise InstrumentError(f"unknown driver kind {kind}")


def identify(mission: pathlib.Path, instrument: dict) -> str:
    """The Inspector's Test: the instrument's *IDN? answer, then the link closed."""
    driver = open_driver(mission, instrument)
    if driver is None:
        raise InstrumentError("no driver: the person is asked")
    try:
        started = time.monotonic()
        answer = driver.identify()
        return answer if answer else f"answered nothing in {time.monotonic() - started:.1f} s"
    finally:
        driver.close()
