# SPDX-License-Identifier: LGPL-2.1
"""Run a mission procedure on a target and file its test record in a new campaign.

    python -m ownstudio_lab.procedure MISSION tests/procedures/step_response.py \\
        --target simulator|board [--board SERIAL] [--twin | --from-record DIR] [--campaign DIR] [--json]

A procedure is a Python file with

    PROCEDURE = {"title": "...", "targets": ["simulator", "board"],
                 "power_on": {"group": "Converter", "name": "Mode", "value": 1},  # if it switches power on
                 "twin": {"v_in": "v_high_V", "load_ohm": "load_ohm"}}           # simulator option <- condition
    def run(target, ctx): ...

ctx.log(text), ctx.ask_number(question), ctx.confirm(question), ctx.options, and
ctx.record(name, procedure, level, cases, inputs=..., versions=..., operator=..., conditions=..., files=...)
which writes the record into the campaign, stamped with the target's identity.

With --twin, a board run brings its simulation: the runner runs the procedure
again on the simulator, at the conditions the board run recorded (mapped to
the harness's options by PROCEDURE["twin"]), in the same campaign, and links
each board record to its simulator record ("twin" in record.json).

With --from-record, only that second phase runs. The board record supplies the
conditions, its campaign receives the simulator record, and the two are linked.
This is the interface behind the result view's "Simulate at these conditions"
action; it never opens a board or switches real power.

On the board, a procedure that switches power on runs only after it consumes
the one-use token file made by OwnStudio after the user confirms (ADR 0010).
The token arguments are an internal runner interface, not a user override.

With --json the runner talks JSON lines, for the app:
    stdout  {"event": "log", "text"} | {"event": "ask", "id", "kind": "number"|"confirm", "question"}
            {"event": "step", "line"} | {"event": "values", "t", "values", "failed", "missing"}
            {"event": "monitor", "objects"}                      (a sequence, W4)
            {"event": "record", "path", "verdict"} | {"event": "done", "status", "error"?}
    stdin   {"id", "answer"}
            {"note"}          W8: a change made in the setup during the run, listed in its record
"""
from __future__ import annotations

import argparse
import hmac
import importlib.util
import json
import pathlib
import queue
import sys
import threading
import time
import traceback

from . import testing
from .target import TargetError, open_target
from .stdio import private_stdin


class ProcedureError(Exception):
    pass


PROGRESS_INTERVAL_S = 0.5   # F4: at most two progress events a second


class Context:
    def __init__(self, mission, target, campaign=None, io=None, options=None):
        self.mission, self.target, self.options = mission, target, options or {}
        self._campaign = campaign
        self.io = io or ConsoleIO()
        self.records = []
        self.conditions = []
        self.watch = []             # W4: the live bar's values, read by a sequence during its waits

    @property
    def campaign(self) -> pathlib.Path:
        if self._campaign is None:
            self._campaign = testing.new_campaign(self.mission)
        return self._campaign

    def log(self, text):
        self.io.log(text)

    def expect(self, simulated_s):
        """F4 (Q175): this run will simulate ``simulated_s`` from now; on the simulator the app
        then shows a bar (simulated time over total) and the time left. On a board it does nothing."""
        harness = getattr(self.target, "harness", None)
        if harness is None or not hasattr(harness, "on_progress"):
            return
        start_sim, start_wall, total = harness.now(), time.monotonic(), float(simulated_s)
        last = [0.0]

        def report(t):
            now = time.monotonic()
            if now - last[0] < PROGRESS_INTERVAL_S:
                return
            last[0] = now
            done = min(max((t - start_sim) / total, 0.0), 1.0) if total > 0 else None
            elapsed = now - start_wall
            left = elapsed / done * (1 - done) if done and done >= 0.02 else None
            self.io.progress({"fraction": done, "simulated_s": t - start_sim, "total_s": total,
                              "elapsed_s": elapsed, "left_s": left})

        harness.on_progress = report

    def ask_number(self, question) -> float:
        return float(self.io.ask("number", question))

    def confirm(self, question) -> bool:
        return bool(self.io.ask("confirm", question))

    def record(self, name, procedure, level, cases, inputs=None, versions=None, operator=None, files=None,
               conditions=None) -> bool:
        out = self.campaign / name
        out.mkdir(parents=True, exist_ok=True)
        for filename, content in (files or {}).items():
            (out / filename).write_text(content)
        identity = self.target.identity()
        board = identity if self.target.kind == "board" else None
        versions = dict(versions or {})
        if self.target.kind == "simulator" and identity:
            versions.update({k: str(v) for k, v in identity.items()})
        passed = testing.write_record(out, procedure, level, self.target.kind, cases, self.mission,
                                      inputs, versions, board, operator, conditions,
                                      notes=list(getattr(self.io, "notes", None) or []))
        testing.write_report(self.mission, out)
        verdict = json.loads((out / "record.json").read_text())["verdict"]
        self.records.append((out, verdict))
        self.conditions.append(dict(conditions or {}))
        self.io.record(out, verdict)
        return passed


class ConsoleIO:
    def log(self, text):
        print(text, flush=True)

    def progress(self, message):
        if message.get("stage"):
            print(message["stage"], flush=True)
        elif message.get("fraction") is not None:
            left = message.get("left_s")
            print(f"simulated {message['fraction']:.0%}" + (f", about {left:.0f} s left" if left else ""), flush=True)

    def ask(self, kind, question):
        while True:
            answer = input(question + (" [y/N] " if kind == "confirm" else " ")).strip()
            if kind == "confirm":
                return answer.lower() in ("y", "yes", "o", "oui")
            try:
                return float(answer.replace(",", "."))
            except ValueError:
                print("a number, please")

    def record(self, path, verdict):
        print(f"record: {path / 'record.md'} ({verdict})", flush=True)

    def fault(self, text):
        print(f"stopped by the board: {text}", file=sys.stderr, flush=True)

    def done(self, status, error=None):
        if error:
            print(f"ERROR: {error}", file=sys.stderr, flush=True)


class JsonIO:
    def __init__(self, out=sys.stdout, inp=None):
        # Windows rush: the reader thread owns the pipe (ownstudio_lab.stdio), or numpy's import and g++ wait on it.
        self.out, self.inp, self.next_id = out, private_stdin(inp), 1
        # W8: the app writes at any time (a note while the run goes on), not only answers: one reader
        # keeps the notes and queues the answers for ask().
        self.notes = []
        self._answers = queue.Queue()
        threading.Thread(target=self._read, daemon=True).start()

    def _read(self):
        for line in self.inp:
            try:
                message = json.loads(line)
            except ValueError:
                continue
            if isinstance(message, dict) and "note" in message:
                self.notes.append(str(message["note"]))
            else:
                self._answers.put(message)
        self._answers.put(None)     # the app closed our stdin

    def emit(self, message):
        self.out.write(json.dumps(message) + "\n")
        self.out.flush()

    def log(self, text):
        self.emit({"event": "log", "text": str(text)})

    def progress(self, message):
        self.emit({"event": "progress", **message})

    def ask(self, kind, question):
        ask_id = self.next_id
        self.next_id += 1
        self.emit({"event": "ask", "id": ask_id, "kind": kind, "question": question})
        while True:
            message = self._answers.get()
            if message is None:
                self._answers.put(None)     # later questions get the same answer
                raise ProcedureError("no answer: the app closed the procedure")
            if isinstance(message, dict) and message.get("id") == ask_id:
                if message.get("answer") is None:
                    raise ProcedureError("cancelled by the user")
                return message["answer"]

    def record(self, path, verdict):
        self.emit({"event": "record", "path": str(path), "verdict": verdict})

    def fault(self, text):
        """W16 (frame 60): Core latched a fault during the run, in its own words."""
        self.emit({"event": "fault", "text": str(text)})

    def done(self, status, error=None):
        message = {"event": "done", "status": status}
        if error:
            message["error"] = error
        self.emit(message)


def load_procedure(path: pathlib.Path):
    spec = importlib.util.spec_from_file_location(f"procedure_{path.stem}", path)
    module = importlib.util.module_from_spec(spec)
    sys.path.insert(0, str(path.parent))
    spec.loader.exec_module(module)
    if not hasattr(module, "run") or not hasattr(module, "PROCEDURE"):
        raise ProcedureError(f"{path.name} has no PROCEDURE and run(target, ctx)")
    return module


def power_guard(power_on, allowed):
    """A guard for BoardTarget: refuse the procedure's power-on write unless allowed."""
    def guard(group, values):
        if not allowed and power_on and group == power_on["group"] and values.get(power_on["name"]) == power_on["value"]:
            raise TargetError("switching the converter on needs a one-time token from OwnStudio's confirmation dialog")
    return guard


def latched_fault(target):
    """W16 (#118): Core's latched fault in its own words (Safety/rFault, Core-staging#190), or None: no fault, a
    simulator, or a firmware without Core's Safety group."""
    if getattr(target, "kind", None) != "board":
        return None
    try:
        text = target.get("Safety").get("rFault")
    except Exception:  # noqa: BLE001 - a firmware before Core's Safety group answers Not Found
        return None
    return None if not text or text == "no fault" else str(text)


def twin_options(meta, conditions):
    """Simulator options for a board run's twin: PROCEDURE["twin"] maps option -> condition name."""
    return {option: conditions[name] for option, name in (meta.get("twin") or {}).items() if name in conditions}


def link_twins(board_records, sim_records, campaign):
    """Write "twin" into each pair of record.json files, as the other record's path in the campaign."""
    for (board_path, _), (sim_path, _) in zip(board_records, sim_records):
        for path, other in ((board_path, sim_path), (sim_path, board_path)):
            rec = json.loads((path / "record.json").read_text())
            rec["twin"] = str(other.relative_to(campaign))
            (path / "record.json").write_text(json.dumps(rec, indent=2) + "\n")


def timeline_dot(mission, title, records, io):
    """F20: every run is a dot on a setup's timeline (try-it step 9). Records stay git-ignored, so the dot
    is the setup's state at the run, and its OwnStudio-Record trailers name the record folders.
    A board run is a "run" dot; a simulator run is a "simulate" dot. Not in a setup (a 1.0 mission): no dot."""
    mission = pathlib.Path(mission)
    if not records or not (mission / "ownstudio" / "setup.yaml").is_file() or not (mission / ".git").exists():
        return None
    from . import setups
    paths = [pathlib.Path(path) for path, _ in records]
    kind = json.loads((paths[0] / "record.json").read_text()).get("target", "")
    board = json.loads((paths[0] / "record.json").read_text()).get("board") or {}
    verdicts = ", ".join(sorted({"recorded" if verdict == "RECORDED" else verdict for _, verdict in records}))
    if kind == "board":
        event, summary = "run", f"{title} on the board {board.get('serial_number', '')}".rstrip() + f" ({verdicts})"
    else:
        event, summary = "simulate", f"{title} on the simulator ({verdicts})"
    trailers = {"OwnStudio-Record": ", ".join(str(path.relative_to(mission)) for path in paths)}
    try:
        return setups.commit_event(mission, event, summary, trailers)
    except Exception as err:  # noqa: BLE001 - the record is filed; a missing dot is reported, not fatal
        io.log(f"The run is filed but not on the timeline: {err}")
        return None


def simulate_record(mission, path, board_path, io, sim_target=None) -> int:
    """Rerun ``path`` on the simulator at one filed board record's conditions."""
    mission = pathlib.Path(mission).resolve()
    board_path = pathlib.Path(board_path).resolve()
    records = testing.records_root(mission).resolve()
    if records not in board_path.parents:
        raise ProcedureError(f"the board record is outside this setup's records folder: {board_path}")
    record_file = board_path / "record.json"
    try:
        board_record = json.loads(record_file.read_text())
    except (OSError, ValueError) as err:
        raise ProcedureError(f"cannot read board record {record_file}: {err}") from err
    if board_record.get("target") != "board":
        raise ProcedureError("only a board record can be simulated at its conditions")
    if board_record.get("twin"):
        raise ProcedureError("this board record already has a simulation")

    module = load_procedure(path)
    meta = module.PROCEDURE
    if "simulator" not in meta.get("targets", []):
        raise ProcedureError(f"{path.name} does not run on the simulator")
    options = twin_options(meta, board_record.get("conditions") or {})
    shown = ", ".join(f"{k} = {v:g}" if isinstance(v, (int, float)) else f"{k} = {v}"
                      for k, v in options.items())
    io.log(f"Simulation of this run, at the board's conditions ({shown or 'the simulator defaults'})…")
    if sim_target is None and hasattr(io, "progress"):
        io.progress({"stage": "Building the control code for the simulator…"})
    target = sim_target or open_target("simulator", mission, **options)
    ctx = Context(mission, target, board_path.parent, io, options)
    try:
        module.run(target, ctx)
    finally:
        target.close()
    if not ctx.records:
        raise ProcedureError(f"{path.name} produced no simulator record")
    link_twins([(board_path, board_record.get("verdict", ""))], ctx.records, board_path.parent)
    timeline_dot(mission, _title(module, mission), ctx.records, io)
    return 1 if any(verdict == "FAIL" for _, verdict in ctx.records) else 0


def run_procedure(mission, path, target_kind, io, board=None, allow_power=False, campaign=None, options=None,
                  target=None, twin=False, twin_target=None, watch=None) -> int:
    """0: every record passed; 1: a record failed; 2: the procedure could not run.
    twin: after a board run, run the procedure on the simulator at the same conditions."""
    module = load_procedure(path)
    meta = module.PROCEDURE
    if target_kind not in meta.get("targets", []):
        raise ProcedureError(f"{path.name} runs on {', '.join(meta.get('targets', []))}, not on the {target_kind}")
    power_on = meta.get("power_on")
    if target_kind == "board" and power_on and not allow_power:
        raise ProcedureError(f"{path.name} switches the converter on: it needs a one-time power token from OwnStudio")
    if target is None:
        if target_kind == "simulator" and hasattr(io, "progress"):
            io.progress({"stage": "Building the control code for the simulator…"})
        target = open_target(target_kind, mission, board, guard=power_guard(power_on, allow_power), **(options or {}))
    # W16: Core keeps the PWM off while a fault is latched: a run would only record 0 V. Say why instead.
    fault = latched_fault(target)
    if fault:
        target.close()
        raise ProcedureError(f"the board's safety is tripped and keeps the converter off: {fault}. "
                             "Open Safety in the Experiment checklist and press Clear.")
    ctx = Context(mission, target, campaign, io, options)
    ctx.watch = list(watch or [])
    try:
        module.run(target, ctx)
        fault = latched_fault(target)
    except Exception:
        fault = latched_fault(target)
        if not fault:
            raise
        # the run broke because the board tripped (no capture, a wait never met): the trip is the reason
        if hasattr(io, "fault"):
            io.fault(fault)
        raise ProcedureError(f"stopped by the board: {fault}") from None
    finally:
        if power_on:
            try:
                target.update(power_on["group"], {power_on["name"]: 0})
            except Exception:  # noqa: BLE001 - best effort, the target may be gone
                pass
        target.close()
    status = 1 if fault or any(v == "FAIL" for _, v in ctx.records) else 0
    if fault and hasattr(io, "fault"):
        io.fault(fault)
    timeline_dot(mission, _title(module, mission), ctx.records, io)
    if twin and target_kind == "board" and ctx.records:
        run_twin(mission, module, ctx, io, twin_target)
    return status


def run_twin(mission, module, board_ctx, io, sim_target=None):
    """The board run's simulation: same procedure, same campaign, the board's conditions."""
    meta = module.PROCEDURE
    if "simulator" not in meta.get("targets", []):
        io.log("No simulation: this procedure does not run on the simulator.")
        return
    conditions = next((c for c in board_ctx.conditions if c), {})
    options = twin_options(meta, conditions)
    shown = ", ".join(f"{k} = {v:g}" if isinstance(v, (int, float)) else f"{k} = {v}" for k, v in options.items())
    io.log(f"Simulation of this run, at the board's conditions ({shown or 'the simulator defaults'})…")
    try:
        if sim_target is None and hasattr(io, "progress"):
            io.progress({"stage": "Building the control code for the simulator…"})
        target = sim_target or open_target("simulator", mission, **options)
        ctx = Context(mission, target, board_ctx.campaign, io, dict(board_ctx.options, **options))
        try:
            module.run(target, ctx)
        finally:
            target.close()
    except Exception as err:  # noqa: BLE001 - the board run stands; its twin is a bonus
        io.log(f"The simulation could not run: {type(err).__name__}: {err}")
        return
    link_twins(board_ctx.records, ctx.records, board_ctx.campaign)
    timeline_dot(mission, _title(module, mission), ctx.records, io)


def _title(module, mission):
    """The procedure's title; the default capture takes the board description's."""
    info = getattr(module, "procedure_info", None)
    if info is not None:
        try:
            return (info(pathlib.Path(mission)) or {}).get("title") or module.PROCEDURE["title"]
        except Exception:  # noqa: BLE001 - a title is cosmetic
            pass
    return module.PROCEDURE.get("title", "Procedure")


DEFAULT_CAPTURE = "default-capture"   # the board's default capture, by name (for AGENTS.md and the terminal)
CALIBRATE_SENSORS = "calibrate-sensors"   # W6: the board's calibration procedure (calibration.py), --option sensor=, phase=


def consume_power_token(token_file, token):
    """Consume an exact token once. Missing, invented and reused tokens all refuse power."""
    if token_file is None or token is None:
        return False
    try:
        expected = token_file.read_text()
    except OSError:
        return False
    try:
        token_file.unlink()
    except OSError:
        return False
    return hmac.compare_digest(expected, token)


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description="Run a mission procedure on a target")
    parser.add_argument("mission", type=pathlib.Path)
    parser.add_argument("procedure", type=pathlib.Path,
                        help=f"path to the procedure, relative to the mission or absolute, {DEFAULT_CAPTURE!r} "
                             f"or {CALIBRATE_SENSORS!r}")
    parser.add_argument("--target", choices=["simulator", "board"], default="simulator")
    parser.add_argument("--board", help="USB serial number of the board")
    parser.add_argument("--power-token-file", type=pathlib.Path, help=argparse.SUPPRESS)
    parser.add_argument("--power-token", help=argparse.SUPPRESS)
    replay = parser.add_mutually_exclusive_group()
    replay.add_argument("--twin", action="store_true", help="after a board run, the same procedure on the simulator")
    replay.add_argument("--from-record", type=pathlib.Path,
                        help="simulate one filed board record at its recorded conditions")
    parser.add_argument("--campaign", type=pathlib.Path)
    parser.add_argument("--option", action="append", default=[], metavar="NAME=VALUE",
                        help="passed to the procedure as ctx.options (numbers parsed)")
    parser.add_argument("--json", action="store_true")
    parser.add_argument("--watch", default="", help="data objects (Group/name, comma-separated) a sequence reads during its waits")
    args = parser.parse_args(argv)
    io = JsonIO() if args.json else ConsoleIO()
    mission = args.mission.resolve()
    if str(args.procedure) == DEFAULT_CAPTURE:
        from . import capture
        path = pathlib.Path(capture.__file__).resolve()
    elif str(args.procedure) == CALIBRATE_SENSORS:
        from . import calibration
        path = pathlib.Path(calibration.__file__).resolve()
    else:
        path = args.procedure if args.procedure.is_absolute() else mission / args.procedure
    options = {}
    for item in args.option:
        name, _, value = item.partition("=")
        try:
            options[name] = float(value)
        except ValueError:
            options[name] = value
    try:
        if args.from_record:
            if args.target != "simulator":
                raise ProcedureError("--from-record runs on the simulator only")
            status = simulate_record(mission, path, args.from_record, io)
        else:
            allow_power = consume_power_token(args.power_token_file, args.power_token)
            status = run_procedure(mission, path, args.target, io, args.board, allow_power, args.campaign, options,
                                   twin=args.twin, watch=[w for w in args.watch.split(",") if w])
        io.done(status)
        return status
    except (ProcedureError, TargetError) as err:
        io.done(2, str(err))
        return 2
    except Exception as err:  # noqa: BLE001 - report anything to the app, then fail
        io.done(2, f"{type(err).__name__}: {err}\n{traceback.format_exc(limit=3)}")
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
