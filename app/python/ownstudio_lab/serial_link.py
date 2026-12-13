# SPDX-License-Identifier: LGPL-2.1
"""The serial data link (slice 3a, W3, frame 28; ADR 0019's amendment, Q273, Q290).

OwnTech's classic examples talk plain text over the board's console: they print
their values as `printk("%.3f:", (double)V1_low_value)` calls ended by
`printk("\\n")`, and take single characters (`case 'p':`) from a menu that `h`
prints ("press p : power mode"). This module reads both from a setup's own
src/main.cpp, so what it finds follows the code as the person edits it:

- `layouts(source)`: the columns of each kind of line the code prints, in order
  (an example may print two kinds, as `power_open_loop_manual_duty` with or
  without its scope memory); a line is read with the layout of its length.
- `commands(source)`: each character of the menu, with its sentence.

Whether a command switches the converter on is the person's mark, kept in the
setup (`ownstudio/serial.yaml`) from then on (W3 round 3, Luiz 2026-12-09).
OwnStudio's list (`serial_commands.json`, one entry per example, written from the
examples at a known commit and checked by a test; Q290: an upstream pull request
may carry it into the examples later) marks the 27 known examples beforehand, so
`p` is already power there. A command with no mark asks once; a power command
asks every time. The commands are the code's (its switch's cases): the bridge
sends nothing else. Adding commands from the Lab, and the interface following the
code as it changes, is a ticket of its own.
"""
from __future__ import annotations

import json
import os
import pathlib
import re

from .reading import TextStream

LIST_FILE = os.path.join(os.path.dirname(__file__), "serial_commands.json")
ORIGIN_FILE = "ownstudio/origin.yaml"

_COMMENTS = re.compile(r"/\*.*?\*/|//[^\n]*", re.S)
# printk("%.3f:", (double)V1_low_value);  printk("%7d:", control_state);  printk("\n");
_PRINT = re.compile(r'\bprintk\s*\(\s*"((?:[^"\\]|\\.)*)"\s*(?:,\s*((?:[^;()]|\((?:[^;()]|\([^;()]*\))*\))*))?\)\s*;')
_VALUE_FORMAT = re.compile(r"^\s*%[-+ 0#]*\d*(?:\.\d+)?(?:hh|h|ll|l|z)?[dufgeixX]\s*:\s*$")
_CASE = re.compile(r"case\s+'(.)'\s*:")
_MENU = re.compile(r"press\s+(\S)\s*:\s*([^|\"\\]*?)\s*(?:\||\\n|\")")


def _strip(source):
    return _COMMENTS.sub(lambda m: re.sub(r"[^\n]", " ", m.group(0)), source)      # same length: positions hold


def column_name(expression):
    """A column's name from the printed expression: `(double)V1_low_value` → V1_low_value,
    `static_cast<double>(Vdq_output.d)` → Vdq_output.d, `is_net_synchronized ? 1 : 0` → is_net_synchronized,
    `scope.get_channel_value(k_app_idx, 1)` → scope_1."""
    text = expression.strip()
    text = re.sub(r"^\(\s*(?:double|float|int|unsigned|uint\d+_t|int\d+_t)\s*\)\s*", "", text)
    cast = re.match(r"^static_cast\s*<[^>]*>\s*\((.*)\)$", text)
    if cast:
        text = cast.group(1).strip()
    text = text.split("?")[0].strip()
    channel = re.match(r"^(\w+)\.get_channel_value\s*\([^,]*,\s*(\d+)\s*\)$", text)
    if channel:
        return f"{channel.group(1)}_{channel.group(2)}"
    name = re.match(r"^[A-Za-z_][\w.]*(?:\[\d+\])?", text)
    return name.group(0) if name else text


def layouts(source):
    """The columns of each kind of data line the code prints: lists of names, distinct, in the order of the code.

    A line is the run of one-value printk calls ("%.3f:") ended by printk("\\n"); a name printed twice in one line
    is numbered (duty_cycle, duty_cycle_2)."""
    out, current = [], []
    for match in _PRINT.finditer(_strip(source)):
        fmt, args = match.group(1), match.group(2)
        if _VALUE_FORMAT.match(fmt) and args:
            current.append(column_name(args))
        elif fmt.strip() in ("\\n", "\\r\\n") and current:
            names, seen = [], {}
            for name in current:
                seen[name] = seen.get(name, 0) + 1
                names.append(name if seen[name] == 1 else f"{name}_{seen[name]}")
            if names not in out:
                out.append(names)
            current = []
        elif "\\n" in fmt:
            current = []        # a sentence ("idle mode\n") ends whatever came before
    return out


def commands(source):
    """The characters the code takes (`case 'p':`), each with its sentence from the menu ("power mode"), in order."""
    clean = _strip(source)
    menu = {}
    for match in _MENU.finditer(source):
        menu.setdefault(match.group(1), match.group(2).strip())
    out, seen = [], set()
    for match in _CASE.finditer(clean):
        char = match.group(1)
        if char in seen:
            continue
        seen.add(char)
        out.append({"char": char, "text": menu.get(char, "")})
    return out


def load_list(path=LIST_FILE):
    with open(path, encoding="utf-8") as f:
        return json.load(f)


def _example_of(setup):
    path = os.path.join(setup, ORIGIN_FILE)
    if not os.path.isfile(path):
        return None
    import yaml
    with open(path, encoding="utf-8") as f:
        return ((yaml.safe_load(f) or {}).get("example") or "").strip("/") or None


SETTINGS_FILE = "ownstudio/serial.yaml"


def load_settings(setup):
    path = os.path.join(setup, SETTINGS_FILE)
    if not os.path.isfile(path):
        return {"commands": []}
    import yaml
    with open(path, encoding="utf-8") as f:
        data = yaml.safe_load(f) or {}
    return {"commands": [c for c in data.get("commands") or [] if isinstance(c, dict) and c.get("send")]}


def save_settings(setup, commands_):
    """Write the order of the commands and the person's marks (what describe gives back as `commands`)."""
    import yaml
    out = []
    for c in commands_:
        send = str(c.get("send") or "")
        if not send:
            continue
        entry = {"send": send}
        if c.get("marked_by") == "person" and c.get("kind") in ("power", "safe"):
            entry["power"] = c["kind"] == "power"
        out.append(entry)
    _write_settings(setup, out)


def _write_settings(setup, out):
    import yaml
    path = os.path.join(setup, SETTINGS_FILE)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    # Written beside it, then renamed over it (#108): the tab reads this file while it is saved, and an "w" open
    # empties it first, so a reader found no commands (the person's marks gone for that moment).
    part = f"{path}.{os.getpid()}.part"
    try:
        with open(part, "w", encoding="utf-8") as f:
            f.write("# The serial link's commands (W3): their order, and whether each switches the converter on.\n"
                    "# The commands themselves are the cases of main.cpp's communication task.\n")
            yaml.safe_dump({"commands": out}, f, sort_keys=False, allow_unicode=True)
        os.replace(part, path)
    finally:
        if os.path.exists(part):
            os.remove(part)


def describe(setup, listing=None, code=None):
    """What the Lab shows for a setup's serial link (frame 28): its example, whether OwnStudio's list holds it, its
    commands in the person's order, each with its kind (power, safe, or unmarked) and where the mark comes from, and
    the layouts of its lines.

    W12 (ADR 0037): `code` is the window's code reading ({"commands": [{char, text, stub}], "layouts"}), the last
    main.cpp that read; without it (the command line, tests) main.cpp is read here with W3's patterns. A command the
    setup keeps (a mark, a place in the order) whose case left the code comes back with "gone": it is shown struck
    through and never sent, until the person renames or removes it."""
    listing = load_list() if listing is None else listing
    if code is None:
        main = os.path.join(setup, "src", "main.cpp")
        source = pathlib.Path(main).read_text(encoding="utf-8", errors="replace") if os.path.isfile(main) else ""
        code = {"commands": [{**c, "stub": False} for c in commands(source)], "layouts": layouts(source)}
    example = _example_of(setup)
    entry = (listing.get("examples") or {}).get(example) if example else None
    found = {}
    for command in code.get("commands") or []:
        char = command["char"]
        if entry is not None and char in entry["power"] + entry["safe"]:
            kind, by = ("power" if char in entry["power"] else "safe"), "list"
        else:
            kind, by = "unmarked", None
        found[char] = {"send": char, "text": command.get("text", ""), "kind": kind, "marked_by": by,
                       "stub": bool(command.get("stub"))}
    out, seen = [], set()
    for stored in load_settings(setup)["commands"]:
        send = str(stored["send"])
        if send in seen:
            continue
        marked = isinstance(stored.get("power"), bool)
        if send in found:
            command = dict(found[send])
        elif marked:
            command = {"send": send, "text": "", "kind": "unmarked", "marked_by": None, "gone": True}
        else:
            continue        # only a place in the order: nothing of the person's is lost
        if marked:
            command["kind"], command["marked_by"] = ("power" if stored["power"] else "safe"), "person"
        out.append(command)
        seen.add(send)
    out += [c for send, c in found.items() if send not in seen]
    return {"example": example, "listed": entry is not None, "commands": out, "layouts": [list(l) for l in code.get("layouts") or []],
            "baud": 115200, "scope": code.get("scope"), "period_us": code.get("periodUs")}


def rename_command(setup, from_send, to_send):
    """A kept command whose case left the code, moved onto another command (its mark and its place)."""
    stored = load_settings(setup)["commands"]
    if not any(str(c["send"]) == from_send for c in stored):
        raise ValueError(f"{from_send!r} is not kept in this setup")
    out = []
    for c in stored:
        send = str(c["send"])
        if send == to_send:
            continue
        out.append({**c, "send": to_send} if send == from_send else c)
    _write_settings(setup, out)


def forget_command(setup, send):
    """A kept command whose case left the code, removed from the setup."""
    _write_settings(setup, [c for c in load_settings(setup)["commands"] if str(c["send"]) != send])


class SendGate:
    """Whether a command may go to the board now: `check(send)` gives None (send it), "power" (it switches the converter
    on: the person confirms every time) or "mark" (nobody has said yet: the person marks it first, nothing is sent).
    Only the setup's commands are sent: anything else is refused."""

    def __init__(self, description):
        self.kinds = {c["send"]: c["kind"] for c in description["commands"] if not c.get("gone")}

    def check(self, send):
        if send not in self.kinds:
            raise ValueError(f"{send!r} is not one of this setup's commands")
        kind = self.kinds[send]
        return {"power": "power", "unmarked": "mark"}.get(kind)


class LayoutStream(TextStream):
    """TextStream with the example's layouts: a line is named by the layout of its length (the first one), and a
    line of another length keeps the first layout's names as far as they go."""

    def __init__(self, emit, layouts_=(), **options):
        self.layouts = [tuple(l) for l in layouts_ if l]
        super().__init__(emit, columns=self.layouts[0] if self.layouts else (), **options)

    def feed(self, line):
        count = len([f for f in re.split(r"[:;,\s]+", line.strip()) if f])
        for layout in self.layouts:
            if len(layout) == count:
                self.columns = layout
                break
        else:
            self.columns = self.layouts[0] if self.layouts else ()
        return super().feed(line)


class SerialTextLink:
    """The open link (round 2): lines from the board's console into samples ("Serial/<column>", the live bar's
    stream) and text events (the tab's roll); characters out through the session's gate.

    `port` has read(size) (returning b"" on its timeout), write(data) and close(): a pyserial Serial or a fake."""

    def __init__(self, port, description, emit_sample, emit_text, emit_capture=None, mission=None):
        import threading
        from .scope_dump import DumpReader
        self.port, self.description = port, description
        self.gate = SendGate(description)
        self.stream = LayoutStream(emit_sample, description["layouts"])
        self.emit_text = emit_text
        # W13: a ScopeMimicry dump takes its lines (they are neither text for the roll nor values for the live bar).
        self.emit_capture, self.mission = emit_capture or (lambda event: None), mission
        self.dump = DumpReader(self._captured, lambda received, total: self.emit_capture(
            {"stage": "progress", "received": received, "total": total}),
            lambda reason: self.emit_capture({"stage": "failed", "reason": reason}),
            expected_samples=(description.get("scope") or {}).get("size"))
        self.buffer = bytearray()
        self.stopped = threading.Event()
        self.thread = threading.Thread(target=self._read, daemon=True)
        self.thread.start()

    def _read(self):
        while not self.stopped.is_set():
            try:
                data = self.port.read(256)
            except OSError:
                break
            if not data:
                continue
            self.buffer.extend(data)
            while b"\n" in self.buffer:
                end = self.buffer.index(b"\n")
                line = bytes(self.buffer[:end]).decode(errors="replace").rstrip("\r")
                del self.buffer[:end + 1]
                if self.dump.feed(line):
                    continue
                self.emit_text(line)
                self.stream.feed(line)

    def reload(self, description):
        """The person changed the commands (a mark, an order, their own) or the code changed (W12): the gate and the
        columns follow at once."""
        self.description = description
        self.gate = SendGate(description)
        self.stream.layouts = [tuple(l) for l in description["layouts"] if l]
        self.dump.expected_samples = (description.get("scope") or {}).get("size")

    def _captured(self, capture):
        """W13: a whole dump: saved as a CSV beside the setup's records, then told to the window."""
        import datetime
        from .scope_dump import trigger_index, write_csv
        from .testing import records_root
        scope = self.description.get("scope") or {}
        period_us = self.description.get("period_us")
        folder = records_root(pathlib.Path(self.mission)) / "captures" if self.mission else pathlib.Path(".")
        folder.mkdir(parents=True, exist_ok=True)
        path = folder / f"{datetime.datetime.now():%Y-%m-%d_%H%M%S}_capture.csv"
        write_csv(capture, path, period_s=period_us * 1e-6 if period_us else 1.0)
        self.emit_capture({"stage": "done", "path": str(path), "channels": capture["channels"], "samples": len(capture["samples"]),
                           "final": capture["final_index"], "trigger": trigger_index(capture["samples"], scope.get("delay")),
                           "periodUs": period_us})

    def cancel_capture(self):
        if self.dump.receiving:
            self.dump.cancel()
            self.emit_capture({"stage": "cancelled"})

    def send(self, send, confirmed=None):
        """{"sent": send}, or {"ask": "power" | "mark"} when the person must say first (nothing sent). A power
        command goes only with confirmed="power", every time; an unmarked one never: it is marked first."""
        kind = self.gate.check(send)
        if kind == "mark" or (kind == "power" and confirmed != "power"):
            return {"ask": kind}
        self.port.write(send.encode())
        return {"sent": send}

    def close(self):
        self.stopped.set()
        try:
            self.port.close()
        except OSError:
            pass
        self.thread.join(timeout=1)


class FakeExamplePort:
    """A classic example on the fake board (storyboard runs and tests): prints its layout's line every period, takes
    its menu's characters (p power, i idle, u and d move the reference, h the menu), and writes each character it
    receives to `log` (a file), so a test can tell what reached the board."""

    def __init__(self, description, high=29.9, period=0.1, log=None):
        import queue
        import threading
        self.description, self.high, self.period, self.log = description, high, period, log
        self.mode, self.reference = 0, 12.0
        self.out = queue.Queue()
        self.closed = threading.Event()
        self.thread = threading.Thread(target=self._print, daemon=True)
        self.thread.start()

    def _value(self, name):
        low = name.lower()
        if low in ("mode", "control_state"):
            return str(self.mode)
        if low in ("vref", "voltage_reference", "voltage_ref") or "reference" in low:
            return f"{self.reference:.3f}"
        if low in ("v_high", "vh", "v_high_value", "v_high_filt"):
            return f"{self.high:.3f}"
        if low.startswith("v1_low") or low in ("v1", "voltage_meas"):
            return f"{self.reference * self.mode:.3f}"
        return "0.000"

    def _print(self):
        layout = (self.description["layouts"] or [[]])[0]
        while not self.closed.wait(self.period):
            if layout and not getattr(self, "dumping", False):
                self.out.put(("".join(f"{self._value(n)}:" for n in layout) + "\n").encode())

    def read(self, size=256):
        import queue
        try:
            return self.out.get(timeout=0.1)
        except queue.Empty:
            return b""

    def write(self, data):
        for char in data.decode():
            if self.log:
                with open(self.log, "a", encoding="utf-8") as f:
                    f.write(char + "\n")
            if char == "p":
                self.mode = 1
                self.out.put(b"power mode\n")
            elif char == "i":
                self.mode = 0
                self.out.put(b"idle mode\n")
            elif char == "u":
                self.reference += 0.5
            elif char == "d":
                self.reference -= 0.5
            elif char == "h":
                self.out.put("".join(f"press {c['send']} : {c['text']}\n" for c in self.description["commands"]).encode())
            elif char in ((self.description.get("scope") or {}).get("retrieve") or []):
                self._dump()

    def _dump(self):
        """W13: the example's scope sent as its dump: a step at 20 % on every channel, paced so the progress shows."""
        import threading
        from .scope_dump import fake_dump
        scope = self.description.get("scope") or {}
        channels, size = scope.get("channels") or ["ch0"], scope.get("size") or 256
        at = round((scope.get("delay") or 0.2) * size)
        rows = [[(12.0 if i >= at else 10.0) + 0.1 * k for k in range(len(channels))] for i in range(size)]
        lines = fake_dump(channels, rows, final=size // 3)

        def send():
            self.dumping = True             # as the examples: the application task dumps instead of printing its line
            try:
                for start in range(0, len(lines), 200):
                    if self.closed.is_set():
                        return
                    self.out.put(("\n".join(lines[start:start + 200]) + "\n").encode())
                    self.closed.wait(0.1)      # about 6 s for 2048 x 6 values: a real dump at 115200 bauds takes ~10 s
            finally:
                self.dumping = False
        threading.Thread(target=send, daemon=True).start()

    def close(self):
        self.closed.set()
