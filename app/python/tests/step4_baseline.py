# SPDX-License-Identifier: LGPL-2.1
"""#53: the accepted step-4 mission harness's load step, run by the Python that has its Pulsim.

The step-4 plant (plant/twist_buck.py) pins Pulsim 2.0.0 and keeps its own 25 ns behaviour, so it no
longer runs in OwnStudio's Python (Pulsim 2.1.0). test_simulation runs this file with
OWNSTUDIO_STEP4_PYTHON and reads one JSON line: the harness's parameters and the four cases.

    python step4_baseline.py <mission> <store_every>
"""
import importlib.util
import json
import pathlib
import sys


def main(mission: pathlib.Path, store_every: int) -> dict:
    spec = importlib.util.spec_from_file_location("sim_harness", mission / "tests" / "sim_harness.py")
    module = importlib.util.module_from_spec(spec)
    sys.modules["sim_harness"] = module
    spec.loader.exec_module(module)
    harness = module.Harness(mission, v_in=40.0, load_ohm=12.0, step_load_ohm=24.0, store_every=store_every)
    harness.update("Converter", {"wVoltageRef_V": 12.0, "Mode": 1})
    harness.advance(0.060)
    harness.environment("load_step", True)
    harness.advance(0.040)
    harness.update("Converter", {"Mode": 0})
    wave = harness.capture()
    spec = importlib.util.spec_from_file_location("step4_response", mission / "tests" / "procedures" / "step_response.py")
    procedure = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(procedure)
    import pulsim
    return {"pulsim": pulsim.__version__, "q": harness.q,
            "cases": [{"id": c["id"], "measured": c["measured"]}
                      for c in procedure.evaluate(harness.q, wave["t"], wave["rV1Low_V"])]}


if __name__ == "__main__":
    print(json.dumps(main(pathlib.Path(sys.argv[1]), int(sys.argv[2]))))
