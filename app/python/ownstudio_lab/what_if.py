# SPDX-License-Identifier: LGPL-2.1-only
"""What-if values (V3, Q256, storyboard frame 20).

board.yaml's ``hardware`` holds the board's own power components (the Twist's L and C per leg). A different
value on the canvas is a *what-if*: predictions and simulations follow it, the board on the bench does not.
Every result names it in its conditions, so a measurement overlaid with a what-if says so first.
"""
from __future__ import annotations

import math
import os
import pathlib

import yaml

# The board values a canvas may change, in the order they are named.
VALUES = (("inductance_H", "L", "H"), ("capacitance_F", "C", "F"))
_PREFIXES = ((1e-9, "n"), (1e-6, "µ"), (1e-3, "m"), (1.0, ""), (1e3, "k"))


def hardware(description: dict) -> dict:
    """@brief The board's own values from a parsed board.yaml: {key: value in SI}, only those it states."""
    own = (description or {}).get("hardware") or {}
    return {key: float(own[key]) for key, _, _ in VALUES if key in own}


def eng(value: float, unit: str) -> str:
    """@brief 8.31e-5, "H" → "83.1 µH": three significant digits, as the app shows values."""
    scale, prefix = next(((s, p) for s, p in reversed(_PREFIXES) if abs(value) >= s), _PREFIXES[0])
    return f"{float(f'{value / scale:.3g}'):g} {prefix}{unit}"


def _board_description(board: str) -> dict:
    dirs = [pathlib.Path(p) for p in os.environ.get("OWNSTUDIO_BOARDS", "").split(os.pathsep) if p]
    dirs.append(pathlib.Path(__file__).resolve().parents[3] / "boards")
    path = next((d / board / "board.yaml" for d in dirs if (d / board / "board.yaml").is_file()), None)
    return yaml.safe_load(path.read_text(encoding="utf-8")) or {} if path else {}


def _setup(mission: pathlib.Path) -> tuple[dict, dict]:
    """@return the board's own values and the values of the board node on the canvas."""
    setup = yaml.safe_load((pathlib.Path(mission) / "ownstudio" / "setup.yaml").read_text(encoding="utf-8")) or {}
    board = setup.get("board")
    own = hardware(_board_description(board)) if isinstance(board, str) and board else {}
    node = next((n for n in (setup.get("canvas") or {}).get("nodes") or []
                 if isinstance(n, dict) and n.get("part") == board), {})
    return own, node.get("values") or {}


def _named(own: dict, values: dict) -> list[dict]:
    out = []
    for key, label, unit in VALUES:
        if key in own and key in values and not math.isclose(float(values[key]), own[key], rel_tol=1e-6):
            out.append({"key": key, "label": label, "unit": unit, "value": float(values[key]), "board": own[key]})
    return out


def of_setup(mission: pathlib.Path) -> list[dict]:
    """@brief The canvas's what-ifs: [{key, label, unit, value, board}], in VALUES order; [] when none."""
    return _named(*_setup(mission))


def sentence(what_ifs: list[dict]) -> str:
    """@brief "L 83.1 µH (the board has 33 µH)", one part per what-if, joined by commas; "" when none."""
    return ", ".join(f"{w['label']} {eng(w['value'], w['unit'])} (the board has {eng(w['board'], w['unit'])})"
                     for w in what_ifs)


def conditions(mission: pathlib.Path, used: dict | None = None) -> dict:
    """@brief A result's conditions for L and C: the values used (``used``, else the canvas's, else the board's),
    and the what-if sentence when one differs from the board. {} for a board OwnStudio has no hardware values for.

    @param used  values the run used instead of the canvas's (a twin at a board record's conditions)
    """
    own, values = _setup(mission)
    values = {**values, **{k: v for k, v in (used or {}).items() if v is not None}}
    out = {key: float(values.get(key, own[key])) for key, _, _ in VALUES if key in own}
    named = sentence(_named(own, out))
    if named:
        out["what_if"] = named
    return out
