// SPDX-License-Identifier: LGPL-2.1-only
// V12: draw.io's viewer renders the filled drawing with no network; the SVG has the canvas's labels, the PDF is one
// page of the drawing's size; a drawing that asks the network is refused; Edit says when draw.io is not installed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Canvas } from '../common/canvas-model.js';
import { WiringDiagrams } from './wiring.js';

const BOARDS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../../../boards');
const canvas: Canvas = {
    nodes: [{ id: 'board', part: 'twist' }, { id: 'src', part: 'dc-source', values: { voltage: 24, limit: 2.5 } }, { id: 'r1', part: 'resistor', values: { ohm: 10 } }],
    wires: [{ from: { node: 'src', port: 'out' }, to: { node: 'board', port: 'HIGH' } }, { from: { node: 'board', port: 'LOW1' }, to: { node: 'r1', port: 'in' } }],
};
// Electron needs a display, even for a hidden window.
const noDisplay = process.platform === 'linux' && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY ? 'no display' : false;

test('the filled drawing, as SVG in the Lab and as SVG and PDF files, with no network', { skip: noDisplay, timeout: 120000 }, async () => {
    const wiring = new WiringDiagrams(() => BOARDS);
    const shown = await wiring.show(canvas);
    assert.ok(shown.ok, JSON.stringify(shown));
    assert.equal(shown.title, 'buck, single leg');
    assert.match(shown.svg, /Supply 24 V · limit 2\.5 A/);
    assert.match(shown.svg, /Load 10 Ω on LOW1/);
    assert.doesNotMatch(shown.svg, /%supply%|%load%/);
    const setup = fs.mkdtempSync(path.join(os.tmpdir(), 'wiring-spec-'));
    try {
        const svg = await wiring.export(setup, canvas, 'svg');
        assert.equal(svg, path.join(setup, 'ownstudio/wiring/buck_single_leg.svg'));
        assert.match(fs.readFileSync(svg, 'utf8'), /^<svg [^>]*width="(\d+)px" height="(\d+)px"/);
        const pdf = await wiring.export(setup, canvas, 'pdf');
        assert.equal(fs.readFileSync(pdf).subarray(0, 5).toString(), '%PDF-');
        let info = '';
        try { info = execFileSync('pdfinfo', [pdf], { encoding: 'utf8' }); } catch { /* poppler not installed: the header is checked */ }
        if (info) {
            assert.match(info, /Pages:\s+1\n/);
            const [, w, h] = /Page size:\s+([\d.]+) x ([\d.]+) pts/.exec(info)!;
            assert.ok(Number(w) > 2 * Number(h), `the page is the drawing's shape, wide: ${w} × ${h} pt`);
        }
        const drawio = await wiring.export(setup, canvas, 'drawio');
        assert.match(fs.readFileSync(drawio, 'utf8'), /supply="24 V" limit="2\.5 A" load="10 Ω on LOW1"/);
    } finally {
        fs.rmSync(setup, { recursive: true, force: true });
    }
});

test('a drawing that asks the network is refused, and says what it asked', { skip: noDisplay, timeout: 120000 }, async () => {
    const boards = fs.mkdtempSync(path.join(os.tmpdir(), 'wiring-boards-'));
    try {
        fs.mkdirSync(path.join(boards, 'twist/wiring'), { recursive: true });
        const xml = fs.readFileSync(path.join(BOARDS, 'twist/wiring/buck_single_leg.drawio'), 'utf8');
        fs.writeFileSync(path.join(boards, 'twist/wiring/buck_single_leg.drawio'), xml.replace('math="0"', 'math="1"'));
        await assert.rejects(new WiringDiagrams(() => boards).show(canvas), /asked the network for https:\/\/\S+mathjax/);
    } finally {
        fs.rmSync(boards, { recursive: true, force: true });
    }
});

test('a canvas without a template says so; Edit says draw.io is not installed', async () => {
    const wiring = new WiringDiagrams(() => BOARDS);
    const before = process.env.OWNSTUDIO_DRAWIO;
    process.env.OWNSTUDIO_DRAWIO = '';
    try {
        const shown = await wiring.show({ ...canvas, wires: canvas.wires.slice(0, 1) });
        assert.deepEqual(shown, { ok: false, reason: 'No wiring diagram yet: wire a load to LOW1 or LOW2.', drawio: false });
        await assert.rejects(wiring.edit(os.tmpdir(), canvas), /draw\.io is not installed/);
    } finally {
        if (before === undefined) { delete process.env.OWNSTUDIO_DRAWIO; } else { process.env.OWNSTUDIO_DRAWIO = before; }
    }
});
