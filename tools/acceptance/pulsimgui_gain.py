# SPDX-License-Identifier: LGPL-2.1
"""PulsimGui's Run uses the setup's control.cpp (trial of 2026-12-01, step 6): change Kp, run, the trace changes.

    python tools/acceptance/pulsimgui_gain.py <setup>      (a throwaway copy: control.cpp is written)

Runs the backend OwnStudio gives PulsimGui, as its Run button does, twice, with Kp as it is and ten times higher.
"""
import pathlib
import re
import sys

import numpy as np

from ownstudio_lab.gui import backend
from ownstudio_lab.simulation import load_project


def run(setup):
    from pulsimgui.services.backend_adapter import BackendCallbacks
    from pulsimgui.services.simulation_service import SimulationService, SimulationSettings
    project, *_ = load_project(setup)
    _, implementation = backend(setup)
    settings = SimulationSettings(t_stop=0.004, t_step=1e-7, output_points=400)
    result = implementation().run_transient(SimulationService().convert_gui_circuit(project), settings, BackendCallbacks(
        progress=lambda *_: None, data_point=lambda *_: None, check_cancelled=lambda: False, wait_if_paused=lambda: None))
    if result.error_message:
        raise SystemExit(f"FAIL PulsimGui's Run: {result.error_message}")
    return np.asarray(result.signals["rV1Low_V"])


def main():
    setup = pathlib.Path(sys.argv[1])
    control = setup / "src" / "control.cpp"
    text = control.read_text(encoding="utf-8")
    kp = float(re.search(r"static const float kp\s*=\s*([-+0-9.eE]+)F?;", text)[1])
    first, again = run(setup), run(setup)
    control.write_text(re.sub(r"(static const float kp\s*=\s*)[-+0-9.eE]+F?;", lambda m: f"{m[1]}{kp * 10:g}F;", text), encoding="utf-8")
    try:
        changed = run(setup)
    finally:
        control.write_text(text, encoding="utf-8")
    same = float(np.max(np.abs(first - again)))
    apart = float(np.max(np.abs(first - changed)))
    ok = same < 1e-9 and apart > 0.1
    print(f"{'ok  ' if ok else 'FAIL'} PulsimGui's Run uses control.cpp: Kp {kp:g} → {kp * 10:g} moves V_LOW1 by up to {apart:.2f} V (the same Kp twice: {same:.1e} V)")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
