// SPDX-License-Identifier: LGPL-2.1-only
import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import {
    PORT_OBJECTS, SHOW_LABEL, addMonitor, csvHeader, recordFileName, gaugeFraction, levelY, liveLimit, portTags, showFromLabel, csvRow, hasMonitor, liveBarProbes, liveLabel, liveUnit, missingReason, removeMonitor, setShow, sparkline
} from './live-bar.js';
import { Canvas } from './canvas-model.js';

const RECORDED = ['rV1Low_V', 'rV2Low_V', 'rVHigh_V', 'rI1Low_A', 'rI2Low_A', 'rIHigh_A', 'rTemp1_degC', 'rTemp2_degC', 'rDuty'];

test('the names a person reads, as the captures and the frames write them', () => {
    assert.deepEqual(RECORDED.map(n => liveLabel(`Measurements/${n}`)),
        ['V_LOW1', 'V_LOW2', 'V_HIGH', 'I_LOW1', 'I_LOW2', 'I_HIGH', 'TEMP1', 'TEMP2', 'DUTY']);
    assert.equal(liveLabel('Converter/Mode'), 'MODE');
    assert.equal(liveLabel('Converter/wVoltageRef_V'), 'VOLTAGE_REF');
    assert.deepEqual(RECORDED.map(n => liveUnit(`Measurements/${n}`) ?? ''), ['V', 'V', 'V', 'A', 'A', 'A', '°C', '°C', '']);
});

test('a value on the bar is a probe on the canvas: added once, removed from both', () => {
    const canvas: Canvas = { nodes: [], wires: [], probes: [{ kind: 'capture', label: 'V_LOW1', object: 'Measurements/rV1Low_V', unit: 'V' }] };
    let next = addMonitor(canvas, 'Measurements/rVHigh_V');
    next = addMonitor(next, 'Measurements/rVHigh_V');
    next = addMonitor(next, 'Measurements/rI1Low_A');
    assert.deepEqual(liveBarProbes(next).map(p => p.label), ['V_HIGH', 'I_LOW1']);
    assert.equal(next.probes!.length, 3, 'the capture probe stays, never on the bar');
    next = removeMonitor(next, 'Measurements/rVHigh_V');
    assert.ok(!hasMonitor(next, 'Measurements/rVHigh_V'));
    assert.deepEqual(next.probes!.map(p => p.label), ['V_LOW1', 'I_LOW1']);
});

test('how a value is shown is saved with its probe; the number is the default and not written', () => {
    let canvas = addMonitor({ nodes: [], wires: [] }, 'Converter/Mode');
    canvas = setShow(canvas, 'Converter/Mode', 'state');
    assert.equal(canvas.probes![0].show, 'state');
    canvas = setShow(canvas, 'Converter/Mode', 'number');
    assert.ok(!('show' in canvas.probes![0]));
});

test('a value the firmware does not publish says so', () => {
    assert.equal(missingReason('Measurements/rNope_V'), 'rNope_V is not published by this firmware (Measurements).');
});

test('the sparkline: the last 10 s, right edge at the newest sample', () => {
    const samples = [0, 5000, 10000, 15000].map((t, i) => ({ t, v: i }));
    const points = sparkline(samples, 100, 22).split(' ');
    assert.equal(points.length, 3, 'the sample 15 s old is out');
    assert.equal(points[0], '0.0,21.0');
    assert.equal(points[2], '100.0,1.0');
    assert.equal(sparkline([{ t: 0, v: 3 }, { t: 100, v: 3 }], 100, 22).split(' ')[0].split(',')[1], '11.0', 'a flat line sits in the middle');
    assert.equal(sparkline([{ t: 0, v: 1 }], 100, 22), '');
    const noise = sparkline([{ t: 0, v: 29.88 }, { t: 100, v: 29.92 }], 100, 22).split(' ').map(p => Number(p.split(',')[1]));
    assert.ok(Math.abs(noise[0] - noise[1]) < 6, `±0.02 V on 29.9 V stays a quiet line: ${noise}`);
});

test('the CSV: time, then each value in the bar\'s order, empty where none was read', () => {
    const probes = liveBarProbes(addMonitor(addMonitor({ nodes: [], wires: [] }, 'Measurements/rVHigh_V'), 'Measurements/rTemp1_degC'));
    assert.equal(csvHeader(probes), 'time_s,V_HIGH_V,TEMP1_degC');
    assert.equal(csvRow(1.5, probes, new Map([['Measurements/rVHigh_V', 29.9]])), '1.500,29.9,');
});

test('the tags beside the ports: hollow until the value is on the bar, the names the fake and the real Twist publish', () => {
    const tags = portTags(addMonitor({ nodes: [], wires: [] }, 'Measurements/rVHigh_V'));
    assert.deepEqual(tags.HIGH, [{ path: 'Measurements/rVHigh_V', label: 'V_HIGH', filled: true }, { path: 'Measurements/rIHigh_A', label: 'I_HIGH', filled: false }]);
    assert.deepEqual(tags.LOW2.map(t => t.label), ['V_LOW2', 'I_LOW2']);
    const published = new Set(RECORDED.map(n => `Measurements/${n}`));
    assert.ok(Object.values(PORT_OBJECTS).flat().every(p => published.has(p)));
});

test('the limit line: I_HIGH against the source\'s limit when one is wired, otherwise the board\'s rating', () => {
    const ratings = { HIGH: { voltage: { sensor: 'V_HIGH', low: 0, high: 70 }, current: { sensor: 'I_HIGH', low: -7, high: 7 } },
        LOW1: { voltage: { sensor: 'V1_LOW', low: 0, high: 70 }, current: { sensor: 'I1_LOW', low: -7, high: 7 } } };
    const bare: Canvas = { nodes: [{ id: 'board', part: 'twist' }], wires: [] };
    assert.deepEqual(liveLimit('Measurements/rIHigh_A', bare, ratings), { value: 7, unit: 'A', origin: "the board's rating" });
    const wired: Canvas = { nodes: [{ id: 'board', part: 'twist' }, { id: 'src', part: 'dc-source', values: { voltage: 30, limit: 1 } }],
        wires: [{ from: { node: 'src', port: 'out' }, to: { node: 'board', port: 'HIGH' } }] };
    assert.deepEqual(liveLimit('Measurements/rIHigh_A', wired, ratings), { value: 1, unit: 'A', origin: "the source's" });
    assert.deepEqual(liveLimit('Measurements/rVHigh_V', wired, ratings), { value: 70, unit: 'V', origin: "the board's rating" });
    assert.equal(liveLimit('Measurements/rTemp1_degC', wired, ratings), undefined);
    assert.equal(liveLimit('Measurements/rV2Low_V', wired, ratings), undefined, 'no rating known for LOW2 here');
});

test('the gauge and the choice of how a value is shown', () => {
    assert.equal(gaugeFraction(0.5, 1), 0.5);
    assert.equal(gaugeFraction(3, 1), 1);
    assert.equal(gaugeFraction(-1, 1), 0);
    assert.equal(showFromLabel(SHOW_LABEL.gauge), 'gauge');
    assert.equal(showFromLabel('nonsense'), undefined);
});

test('the larger plot: zero to the limit, the limit line at the top', () => {
    const points = sparkline([{ t: 0, v: 0.5 }, { t: 100, v: 0.5 }], 100, 42, 10000, [0, 1]).split(' ');
    assert.equal(points[1], '100.0,21.0');
    assert.equal(levelY(1, 42, [0, 1]), 1);
});

test('a recording is filed beside the captures, named by when it started', () => {
    assert.equal(recordFileName(new Date(2026, 11, 9, 7, 5, 3)), 'ownstudio/records/live-2026-12-09_07-05-03.csv');
});
