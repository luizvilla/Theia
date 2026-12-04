#!/usr/bin/env python3
# SPDX-License-Identifier: LGPL-2.1-only
"""V12 (Q271): makes boards/twist/wiring/*.drawio from TWIST's own wiring diagrams (docs/images in
owntech-foundation/TWIST, CERN-OHL-S-2.0): the drawing is kept as it is; OwnStudio adds the labels it fills from
the canvas, as draw.io placeholders (%supply%, %limit%, %load%...) whose values sit on the diagram's root cell.
Math is switched off (the drawings use none, and draw.io's math needs the network).
    python3 tools/wiring/add_placeholders.py <folder with TWIST's wiring_diagram_buck*.drawio> boards/twist/wiring
"""
import re
import sys
from pathlib import Path

SUPPLY = '#b2532a'      # the canvas's colours: the source, the load
LOAD = '#2c6f9e'
# TWIST's file → ours, and the labels added: (id, text, colour, x, y) in the drawing's top group (id 2).
TEMPLATES = {
    'wiring_diagram_buck_single_leg.drawio': ('buck_single_leg.drawio', [
        ('ownstudio-supply', 'Supply %supply% · limit %limit%', SUPPLY, 0, -40),
        ('ownstudio-load', 'Load %load%', LOAD, 220, 336)]),
    'wiring_diagram_buck.drawio': ('buck_shared_load.drawio', [
        ('ownstudio-supply', 'Supply %supply% · limit %limit%', SUPPLY, 0, -40),
        ('ownstudio-load', 'Load %load%', LOAD, 220, 336)]),
    'wiring_diagram_buck_independent.drawio': ('buck_independent.drawio', [
        ('ownstudio-supply', 'Supply %supply% · limit %limit%', SUPPLY, 0, -40),
        # One under the other: two labels side by side would touch at a size that reads.
        ('ownstudio-load1', 'Load %load1%', LOAD, 200, 336),
        ('ownstudio-load2', 'Load %load2%', LOAD, 200, 368)]),
}
ROOT = '<object label="" supply="?" limit="?" load="?" load1="?" load2="?" id="0">\n          <mxCell />\n        </object>'


def label(cell_id: str, text: str, colour: str, x: float, y: float) -> str:
    style = f'text;html=0;align=left;verticalAlign=middle;fontFamily=monospace;fontStyle=1;fontSize=22;fontColor={colour};'
    return (f'<object label="{text.replace("·", "&#183;")}" placeholders="1" id="{cell_id}">\n'
            f'          <mxCell style="{style}" vertex="1" parent="2">\n'
            f'            <mxGeometry x="{x}" y="{y}" width="480" height="30" as="geometry" />\n'
            f'          </mxCell>\n        </object>')


def make(source: Path, target: Path, labels: list) -> None:
    xml = source.read_text(encoding='utf-8')
    xml, n = re.subn(r'<mxCell id="0"\s*/>', ROOT, xml, count=1)
    assert n == 1, f'{source}: no root cell'
    xml = xml.replace('math="1"', 'math="0"')
    added = '\n        '.join(label(*spec) for spec in labels)
    xml, n = re.subn(r'(\s*)</root>', lambda m: f'\n        {added}{m.group(1)}</root>', xml, count=1)
    assert n == 1, f'{source}: no </root>'
    target.write_text(xml, encoding='utf-8')


if __name__ == '__main__':
    src, out = Path(sys.argv[1]), Path(sys.argv[2])
    out.mkdir(parents=True, exist_ok=True)
    for name, (ours, labels) in TEMPLATES.items():
        make(src / name, out / ours, labels)
        print(out / ours)
