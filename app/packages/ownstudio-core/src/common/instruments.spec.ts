// SPDX-License-Identifier: LGPL-2.1-only
// W5 (#91): the canvas's instruments, named as ownstudio_lab/instruments.py names them.
import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { INSTRUMENT_PARTS, addressLink, canvasInstruments, driverNote } from './instruments.js';
import { Canvas, simulationMissing } from './canvas-model.js';
import { checkValue } from './value-edit.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '../../../../..');
const json = JSON.parse(fs.readFileSync(path.join(repo, 'app/python/ownstudio_lab/instrument_parts.json'), 'utf8'));

test('the parts are the Python driver\'s', () => {
    for (const [part, def] of Object.entries(json) as [string, { label: string; settings: object; reads: object; asked?: string[] }][]) {
        assert.deepEqual(INSTRUMENT_PARTS[part], { label: def.label, settings: def.settings, reads: def.reads, ...(def.asked ? { asked: def.asked } : {}) }, part);
    }
    assert.deepEqual(Object.keys(INSTRUMENT_PARTS).sort(), Object.keys(json).sort());
});

test('names from the canvas, as test_instruments.py names them', () => {
    const canvas: Canvas = {
        nodes: ['s:dc-source', 'b:twist', 'r:resistor', 'l1:electronic-load', 'l2:electronic-load', 'l3:electronic-load',
            'm1:multimeter', 'm2:multimeter'].map(s => ({ id: s.split(':')[0], part: s.split(':')[1] })),
        wires: [{ from: { node: 's', port: 'out' }, to: { node: 'b', port: 'HIGH' } },
            { from: { node: 'b', port: 'LOW2' }, to: { node: 'l2', port: 'in' } },
            { from: { node: 'r', port: 'in' }, to: { node: 'b', port: 'LOW1' } }],
    };
    assert.deepEqual(Object.keys(canvasInstruments(canvas)),
        ['DC source on HIGH', 'Electronic load', 'Electronic load on LOW2', 'Electronic load 2', 'Multimeter', 'Multimeter 2']);
});

test('the block says who sets the value on the board (frame 27)', () => {
    const canvas: Canvas = { nodes: [{ id: 'b', part: 'twist' }, { id: 'l', part: 'electronic-load' },
        { id: 's', part: 'dc-source', driver: { kind: 'scpi', address: '192.168.1.40:5025' } }], wires: [] };
    const named = canvasInstruments(canvas);
    assert.equal(driverNote(named['Electronic load'], 'current'), 'driver: none, so the person is asked');
    assert.equal(driverNote(named['DC source'], 'voltage'), 'driver: SCPI 192.168.1.40:5025');
    assert.equal(driverNote(named['DC source'], 'limit'), 'the person is asked: a driver never sets a limit');
});

test('an address says how it is reached, as instruments.py opens it', () => {
    assert.deepEqual(addressLink('192.168.1.40'), { ok: true, link: 'network, 192.168.1.40 port 5025' });
    assert.deepEqual(addressLink('lab-load:5026'), { ok: true, link: 'network, lab-load port 5026' });
    assert.deepEqual(addressLink('/dev/ttyUSB0@115200'), { ok: true, link: 'serial port /dev/ttyUSB0, 115200 baud' });
    assert.deepEqual(addressLink('COM3'), { ok: true, link: 'serial port COM3, 9600 baud' });
    assert.equal(addressLink('http://lab/load').ok, false);
    assert.equal(addressLink('').ok, false);
});

test("an electronic load's current is bounded by its port; the simulator says it models resistors", () => {
    const canvas: Canvas = { nodes: [{ id: 's', part: 'dc-source' }, { id: 'b', part: 'twist' }, { id: 'l', part: 'electronic-load' }],
        wires: [{ from: { node: 's', port: 'out' }, to: { node: 'b', port: 'HIGH' } }, { from: { node: 'l', port: 'in' }, to: { node: 'b', port: 'LOW1' } }] };
    const ratings = { LOW1: { current: { sensor: 'I1_LOW', low: -7, high: 7 } } };
    assert.deepEqual(checkValue(canvas, 'l', 'current', '2 A', { ratings }), { ok: true, value: 2 });
    assert.deepEqual(checkValue(canvas, 'l', 'current', '9 A', { ratings }), { ok: false, reason: "9 A is above LOW1's 7 A rating. The value stays 1 A." });
    assert.equal(simulationMissing(canvas), 'The simulator models a resistor on LOW1, not an electronic load: put a resistor there to simulate.');
});
