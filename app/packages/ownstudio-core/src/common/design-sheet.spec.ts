// SPDX-License-Identifier: LGPL-2.1-only
import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import { filterArgs, fromSlider, gainLines, gainsDiffer, loopArgs, predictedAt, predictionArgs, rippleOnCurve, toSlider } from './design-sheet.js';
import { eng, parseEng } from './units.js';

test('the filter sheet sends the canvas values unless the user is trying others', () => {
    assert.deepEqual(filterArgs({ vOut: 12, stepA: 0.5, rippleMax: 0.1 }), ['--v-out', 12, '--step', 0.5, '--ripple-max', 0.1]);
    assert.deepEqual(filterArgs({ L: 47e-6, vOut: 12, stepA: 0.5, rippleMax: 0.1 }).slice(-2), ['--L', 47e-6]);
});

test('Apply is the only way the loop sheet writes control.cpp', () => {
    assert.deepEqual(loopArgs(undefined, undefined), []);
    assert.deepEqual(loopArgs(0.001, 1e-4), ['--kp', 0.001, '--ti', 1e-4]);
    assert.deepEqual(loopArgs(0.001, 1e-4, true), ['--kp', 0.001, '--ti', 1e-4, '--apply']);
});

test('gains read back from a float file are not a change', () => {
    assert.equal(gainsDiffer({ kp: 0.000215, ti: 7.5175e-5 }, { kp: 0.000215, ti: 7.5175e-5 }), false);
    assert.equal(gainsDiffer({ kp: 0.000215, ti: 7.5175e-5 }, { kp: 0.0002150000001, ti: 7.5175e-5 }), false);
    assert.equal(gainsDiffer({ kp: 0.0003, ti: 7.5175e-5 }, { kp: 0.000215, ti: 7.5175e-5 }), true);
});

test('log sliders round-trip to three significant digits', () => {
    for (const v of [10e-6, 33e-6, 47e-6, 150e-6]) {
        assert.ok(Math.abs(fromSlider(toSlider(v, 10e-6, 150e-6), 10e-6, 150e-6) - v) / v < 0.01);
    }
    assert.equal(toSlider(1, 10e-6, 150e-6), 1000);
});

test('engineering notation both ways', () => {
    assert.equal(eng(33e-6, 'H'), '33 µH');
    assert.equal(eng(30, 'V'), '30 V');
    assert.equal(eng(0.0484, 'V'), '48.4 mV');
    assert.equal(eng(200000, 'Hz'), '200 kHz');
    assert.equal(parseEng('47u'), 47e-6);
    assert.equal(parseEng('47 µH'), 47e-6);
    assert.equal(parseEng('4.7e-5'), 4.7e-5);
    assert.equal(parseEng('abc'), undefined);
});

test('F15: the dot is read off the ripple curve at L, so it stays on it while L is dragged', () => {
    const curve = { inductance_H: [10e-6, 20e-6, 40e-6], ripple_V: [0.4, 0.2, 0.1] };
    assert.equal(rippleOnCurve(curve, 20e-6), 0.2);
    assert.ok(Math.abs(rippleOnCurve(curve, Math.sqrt(10e-6 * 20e-6)) - 0.3) < 1e-12, 'halfway on the log axis');
    assert.equal(rippleOnCurve(curve, 5e-6), 0.4, 'below the sweep: its first point');
    assert.equal(rippleOnCurve(curve, 80e-6), 0.1, 'above the sweep: its last point');
});

test('F11: the links to Kp and Ti find their lines in control.cpp', () => {
    const text = ['#include "pid.h"', '', 'static const float kp = 0.00201F;', 'static const float Ti = 1.2e-3F;',
        '    PidParams params(period_s, kp, Ti, Td, N, lower_bound, upper_bound);'].join('\n');
    assert.deepEqual(gainLines(text), { kp: 3, ti: 4 });
    assert.deepEqual(gainLines('int main() {}'), {});
});

test('V1: the Lab predicts at the run\'s own conditions and gains', () => {
    const conditions = { v_high_V: 29.9, load_ohm: 10, reference_from_V: 10, reference_to_V: 12, kp: 0.0003, ti_s: 8e-5, source_limit_A: 2 };
    assert.deepEqual(predictionArgs(conditions),
        ['--step-from', 10, '--step-to', 12, '--v-in', 29.9, '--load', 10, '--kp', 0.0003, '--ti', 8e-5]);
    // A record made before the gains were filed: control.cpp at its commit; today's when its tree was dirty.
    const older = { reference_from_V: 10, reference_to_V: 12 };
    assert.deepEqual(predictionArgs(older, { commit: '844f6f6', dirty: false }), ['--step-from', 10, '--step-to', 12, '--gains-at', '844f6f6']);
    assert.deepEqual(predictionArgs(older, { commit: '844f6f6', dirty: true }), ['--step-from', 10, '--step-to', 12]);
    assert.deepEqual(predictionArgs(conditions, { commit: '844f6f6', dirty: false })?.includes('--gains-at'), false);
    // V3: at the L and C the run had (a what-if, or the board's own), not today's canvas.
    assert.deepEqual(predictionArgs({ ...conditions, inductance_H: 83.1e-6, capacitance_F: 14.1e-6 })?.slice(-4),
        ['--L', 83.1e-6, '--C', 14.1e-6]);
    // Not a reference step: nothing to predict.
    assert.equal(predictionArgs({ v_high_V: 30 }), undefined);
    assert.equal(predictionArgs(undefined), undefined);
});

test('V1: the predicted curve is read at the measurement\'s own times', () => {
    const step = { t_s: [-0.01, 0, 0.01, 0.02], v_out_V: [10, 10, 11, 12] };
    assert.deepEqual(predictedAt(step, [-0.02, -0.005, 0.005, 0.015, 0.02, 0.03]).map((v: number) => Number.isNaN(v) ? 'gap' : v),
        ['gap', 10, 10.5, 11.5, 12, 'gap']);
});
