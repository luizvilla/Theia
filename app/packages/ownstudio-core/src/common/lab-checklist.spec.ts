// SPDX-License-Identifier: LGPL-2.1-only
import * as assert from 'assert';
import { test } from 'node:test';
import { Canvas } from './canvas-model.js';
import { LAB_CHECK_IDS, LabChecklistInput, checkHover, labChecklist, readingsLine } from './lab-checklist.js';

const canvas: Canvas = {
    nodes: [
        { id: 'source', part: 'dc-source', values: { voltage: 30, limit: 1 } },
        { id: 'board', part: 'twist' },
        { id: 'load', part: 'resistor', values: { ohm: 33 } },
    ],
    wires: [
        { from: { node: 'source', port: 'out' }, to: { node: 'board', port: 'HIGH' } },
        { from: { node: 'board', port: 'LOW1' }, to: { node: 'load', port: 'in' } },
    ],
};

const ready = (overrides: Partial<LabChecklistInput> = {}): LabChecklistInput => ({
    canvas, boardProduct: 'TWIST_V1_4_2', firmware: 'matches', firmwareHash: '584efeb00', highVoltage: 29.9,
    outputs: { LOW1: { voltage: 0, current: 0, voltageMax: 70, currentMax: 7 } },
    procedure: { title: 'Capture', valid: true }, ...overrides,
});

test('all seven Lab buttons hold for the intended Twist bench, in ADR 0039\'s order', () => {
    const checks = labChecklist(ready());
    assert.deepEqual(checks.map(check => check.label), ['Board', 'Firmware', 'Sources', 'Loads', 'Safety', 'Instruments', 'Procedure']);
    assert.deepEqual(checks.map(check => check.id), LAB_CHECK_IDS);
    assert.ok(checks.every(check => check.ok), checks.map(check => check.sentence).join('\n'));
});

test('T7: a board left with the TIMING image turns Run red and offers to put the firmware back (frame T-8)', () => {
    const check = labChecklist(ready({ firmware: 'timing', firmwareHash: 'timing:9c1d7a2b3' })).find(c => c.id === 'firmware')!;
    assert.equal(check.ok, false);
    assert.equal(check.sentence, "TIMING image on the board, not this setup's firmware. Put it back first.");
    assert.equal(check.action, 'timing-restore');
});

test('a bare Spin turns Run red with its sentence', () => {
    const check = labChecklist(ready({ boardProduct: 'SPIN_V1' }))[0];
    assert.equal(check.ok, false);
    assert.equal(check.sentence, 'A bare Spin is connected; the canvas needs Twist 1.4.2.');
});

test('a dead HIGH turns Run red and tells the user to switch the supply on', () => {
    const check = labChecklist(ready({ highVoltage: 0.2 }))[2];
    assert.equal(check.id, 'sources');
    assert.equal(check.ok, false);
    assert.equal(check.sentence, 'HIGH is 0.2 V; the canvas says 30 V. Switch the supply on.');
});

test('a 20 percent HIGH mismatch turns Run red with the tolerance', () => {
    const check = labChecklist(ready({ highVoltage: 24 }))[2];
    assert.equal(check.ok, false);
    assert.match(check.sentence, /20 % low; it must be within 10 %/);
});

test('an output cannot be called inside limits without all live measurements', () => {
    const check = labChecklist(ready({ outputs: { LOW1: { voltage: 0, voltageMax: 70, currentMax: 7 } } }))[4];
    assert.equal(check.id, 'safety');
    assert.equal(check.ok, false);
    assert.match(check.sentence, /LOW1 has no live current reading/);
});

test('F6: the firmware line names both builds and offers the one action that fixes it', async () => {
    const { firmwareCheck } = await import('./lab-checklist.js');
    const base = { canvas: { nodes: [], wires: [] }, outputs: {}, boardProduct: 'TWIST_V1_4_2' };
    const unplugged = firmwareCheck({ canvas: { nodes: [], wires: [] }, outputs: {}, firmware: 'unknown', latestBuildHash: '8a0a099bc5c20324' });
    assert.equal(unplugged.sentence, 'Connect the board to read its firmware.');
    assert.equal(unplugged.action, undefined);
    // Luiz's trial: the board ran d4c7, the code was built as 8a0a and not uploaded.
    const trial = firmwareCheck({ ...base, firmware: 'differs', firmwareHash: 'd4c7e553b9c495a1',
        latestBuildHash: '8a0a099bc5c20324', sourcesHash: '8a0a099bc5c20324' });
    assert.equal(trial.sentence, 'The board runs build d4c7e553; your code is build 8a0a099b, built and not uploaded.');
    assert.equal(trial.action, 'upload');
    const edited = firmwareCheck({ ...base, firmware: 'differs', firmwareHash: 'd4c7e553b9c495a1',
        latestBuildHash: '8a0a099bc5c20324', sourcesHash: 'ffff0000ffff0000' });
    assert.equal(edited.sentence, 'The board runs build d4c7e553; your code changed since build 8a0a099b.');
    assert.equal(edited.action, 'build-upload');
    const stale = firmwareCheck({ ...base, firmware: 'prebuilt', firmwareHash: '8a0a099bc5c20324',
        latestBuildHash: '8a0a099bc5c20324', sourcesHash: 'ffff0000ffff0000' });
    assert.equal(stale.sentence, 'The board runs build 8a0a099b, your latest build; your code changed since.');
    assert.equal(stale.action, 'build-upload');
    const never = firmwareCheck({ ...base, firmware: 'differs', firmwareHash: 'd4c7e553b9c495a1', sourcesHash: 'ffff0000ffff0000' });
    assert.equal(never.sentence, 'The board runs build d4c7e553; this setup has not been built yet.');
    const ok = firmwareCheck({ ...base, firmware: 'matches', firmwareHash: '8a0a099bc5c20324' });
    assert.equal(ok.ok, true);
    assert.equal(ok.action, undefined);
});

test('F8: with several boards and none chosen, the board line asks for one and offers the picker', () => {
    const base = labChecklist(ready({ boardProduct: undefined })).find(c => c.id === 'board')!;
    assert.match(base.sentence, /^Connect Twist 1\.4\.2/);
    const several = labChecklist(ready({ boardProduct: undefined, boardsToChoose: 2 })).find(c => c.id === 'board')!;
    assert.equal(several.ok, false);
    assert.equal(several.sentence, '2 boards are connected: choose the one this setup works with.');
    assert.equal(several.action, 'select-board');
});

test('#61: with the supply off the outputs are not called safe, whatever they read', () => {
    const outputs = labChecklist(ready({ highVoltage: 0.3, outputs: {
        LOW1: { voltage: -10.3, current: 0, voltageMax: 70, currentMax: 7 }, LOW2: { voltage: -11.2, current: 0, voltageMax: 70, currentMax: 7 } } }))[4];
    assert.equal(outputs.ok, false);
    assert.match(outputs.sentence, /cannot be read until HIGH is present/);
    assert.doesNotMatch(outputs.sentence, /10\.3/);
});

const byId = (input: LabChecklistInput) => Object.fromEntries(labChecklist(input).map(check => [check.id, check]));

test('W15 (ADR 0039): the capture needs no instrument: Instruments green, its hover "none needed"', () => {
    const { instruments, sources, loads, safety } = byId(ready());
    assert.equal(instruments.ok, true);
    assert.equal(checkHover(instruments), 'none needed');
    assert.equal(checkHover(sources), 'HIGH · 29.9 V measured, canvas 30 V (within 10 %).');
    assert.equal(checkHover(loads), '33 Ω on LOW1.');
    assert.equal(checkHover(safety), 'LOW1 0 V, inside 70 V / 7 A.');
});

test('W15: the calibration\'s needs: a resistor and a voltmeter on LOW1, each by port in the hover', () => {
    const needs = { sources: [{ port: 'HIGH' }], loads: [{ port: 'LOW1', kind: 'resistor' }], instruments: [{ kind: 'voltmeter', port: 'LOW1' }] };
    const { instruments, loads } = byId(ready({ procedure: { title: 'Calibrate V_LOW1', valid: true, needs } }));
    assert.equal(instruments.ok, true);
    assert.equal(checkHover(instruments), 'Your voltmeter across LOW1.');
    assert.equal(loads.ok, true);
    // the same needs on LOW2, where the canvas has nothing: Loads grey, its hover names LOW2
    const low2 = { sources: [{ port: 'HIGH' }], loads: [{ port: 'LOW2', kind: 'resistor' }], instruments: [{ kind: 'voltmeter', port: 'LOW2' }] };
    const grey = byId(ready({ procedure: { title: 'Calibrate V_LOW2', valid: true, needs: low2 } })).loads;
    assert.equal(grey.ok, false);
    assert.equal(checkHover(grey), 'Set and connect a resistor on LOW2.');
});

test('W15: a source need with a voltage range the canvas does not meet', () => {
    const needs = { sources: [{ port: 'HIGH', volts: [40, 60] as [number, number] }], loads: [], instruments: [] };
    const { sources, loads } = byId(ready({ procedure: { title: 'P', valid: true, needs } }));
    assert.equal(sources.ok, false);
    assert.match(sources.sentence, /this procedure needs 40 to 60 V/);
    assert.equal(loads.ok, true);
    assert.equal(checkHover(loads), 'none needed');
});

test('W15: a run holds the board: Board grey "In use by the run", Firmware as checked when it started', () => {
    const { board, firmware } = byId(ready({ boardProduct: undefined, boardBusy: 'run', firmware: 'unknown' }));
    assert.equal(board.ok, false);
    assert.equal(checkHover(board), 'In use by the run.');
    assert.equal(firmware.ok, true);
});

test('W15: several items, one failing: the hover names it first; an action is a click on the button', () => {
    const two: Canvas = { ...canvas, wires: [...canvas.wires, { from: { node: 'board', port: 'LOW2' }, to: { node: 'load', port: 'in' } }] };
    const safety = byId(ready({ canvas: two, outputs: { LOW1: { voltage: 0, current: 0, voltageMax: 70, currentMax: 7 } } })).safety;
    assert.equal(safety.ok, false);
    assert.deepEqual(checkHover(safety).split('\n'), ['Not ready: LOW2.', 'LOW1 0 V, inside 70 V / 7 A.', 'LOW2 has no live voltage reading.', 'Click: open Safety.']);
    const firmware = byId(ready({ firmware: 'differs', firmwareHash: 'd4c7e553', latestBuildHash: '8a0a099b', sourcesHash: '8a0a099b' })).firmware;
    assert.match(checkHover(firmware), /Click: Upload\.$/);
});

test('W15 (frame 36): the power dialog\'s line of live readings', () => {
    assert.equal(readingsLine(labChecklist(ready({ outputs: { LOW1: { voltage: -0.4, current: 0, voltageMax: 70, currentMax: 7 } } }))),
        'HIGH 29.9 V, LOW1 −0.4 V');
});

test('W16 (frame 58): a fault Core latched turns Safety red with Core\'s words and how to clear it, before any power dialog', () => {
    const fault = 'hardware trip: I1_LOW high limit (COMP3->FLT1); clear: PWM off, clearFault()';
    const checks = labChecklist(ready({ safety: { fault, reboot: false } }));
    const safety = byId(ready({ safety: { fault, reboot: false } })).safety;
    assert.equal(safety.ok, false);
    assert.equal(safety.sentence, 'I_LOW1 trip: hardware trip: I1_LOW high limit (COMP3->FLT1). Open Safety and press Clear.');
    assert.equal(checks.find(check => !check.ok)!.id, 'safety');
    assert.equal(safety.alarm, true);
    assert.equal(byId(ready()).safety.alarm, undefined);
    assert.deepEqual(checkHover(safety).split('\n')[0], 'Not ready: Safety.');
    assert.equal(byId(ready({ safety: { fault: 'no fault', reboot: false } })).safety.ok, true);
    assert.equal(byId(ready({ safety: null })).safety.ok, true);
});
