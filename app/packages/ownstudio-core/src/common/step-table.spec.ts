// SPDX-License-Identifier: LGPL-2.1-only
// V11 (frame 23): the table is right on synthetic steps whose metrics are known in closed form, and a sentence appears
// only where a difference is larger than the noise of both curves.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { StepCurve, cellText, stepMetrics, stepTable } from './step-table.js';
import { parseWaveform } from './waveform.js';

const DT = 1e-4;                     // the scope's 100 µs
/** A 10 → 12 V first-order step with time constant tau, from -20 ms to 80 ms, with gaussian noise of sigma (seeded). */
function firstOrder(tau: number, sigma = 0, seed = 1, delay = 0): StepCurve {
    let s = seed;
    const rnd = () => { s = (s * 1103515245 + 12345) % 2147483648; return s / 2147483648; };
    const gauss = () => Math.sqrt(-2 * Math.log(rnd() + 1e-12)) * Math.cos(2 * Math.PI * rnd());
    const t: number[] = [], v: number[] = [], i: number[] = [];
    for (let k = -200; k <= 800; k++) {
        const x = k * DT, u = x >= delay ? 1 - Math.exp(-(x - delay) / tau) : 0;
        t.push(x); v.push(10 + 2 * u + sigma * gauss()); i.push(1 + 0.2 * u + (x >= delay ? 0.3 * Math.exp(-(x - delay) / tau) : 0));
    }
    return { t, v, i };
}
/** A 10 → 12 V second-order step: damping zeta, natural frequency wn. */
function secondOrder(zeta: number, wn: number): StepCurve {
    const t: number[] = [], v: number[] = [];
    const wd = wn * Math.sqrt(1 - zeta * zeta), phi = Math.acos(zeta);
    for (let k = -200; k <= 800; k++) {
        const x = k * DT;
        t.push(x); v.push(x < 0 ? 10 : 10 + 2 * (1 - Math.exp(-zeta * wn * x) * Math.sin(wd * x + phi) / Math.sqrt(1 - zeta * zeta)));
    }
    return { t, v };
}
const close = (actual: number | undefined, expected: number, within: number, what: string) =>
    assert.ok(actual !== undefined && Math.abs(actual - expected) <= within, `${what}: ${actual} against ${expected} ± ${within}`);

test('a first-order step: level, final error, rise ln 9·τ, settling ln 50·τ, no overshoot, peak current', () => {
    const tau = 4e-3;
    const m = stepMetrics(firstOrder(tau), 12);
    close(m.before.value, 10, 1e-9, 'level before');
    close(m.finalError.value, 0, 1e-3, 'final error, mV');
    close(m.rise.value, Math.log(9) * tau * 1e3, 0.1, 'rise 10–90 %, ms');
    close(m.settling.value, Math.log(50) * tau * 1e3, 0.1, 'settling 2 %, ms');
    close(m.overshoot.value, 0, 0.01, 'overshoot, %');
    close(m.peakCurrent.value, 1.3, 1e-9, 'peak current, A');
});

test('a second-order step: overshoot exp(−ζπ/√(1−ζ²))', () => {
    const zeta = 0.5;
    const m = stepMetrics(secondOrder(zeta, 2 * Math.PI * 100), 12);
    close(m.overshoot.value, Math.exp(-zeta * Math.PI / Math.sqrt(1 - zeta * zeta)) * 100, 0.2, 'overshoot, %');
});

test('a sentence only where a difference is larger than the noise of both curves', () => {
    const simulated = firstOrder(4e-3);
    // Rise 10–90 % = ln 9 · τ: 1.3 ms more is τ + 0.59 ms.
    const slower = firstOrder(4e-3 + 1.3e-3 / Math.log(9), 0.005);
    const table = stepTable({ to: 12, simulated, measured: slower });
    const rise = table.sentences.find(s => s.startsWith('Measured rises'));
    assert.match(rise ?? '', /^Measured rises 1\.[2-4] ms later than simulated \(noise ±0\.[1-3] ms\)\.$/, table.sentences.join(' | '));
    // The same curve with its noise only: nothing to say.
    assert.deepEqual(stepTable({ to: 12, simulated, measured: firstOrder(4e-3, 0.005, 7) }).sentences, []);
    // Two noiseless curves a hair apart: within the table's last digit, nothing to say.
    assert.deepEqual(stepTable({ to: 12, simulated, measured: firstOrder(4e-3 + 1e-6) }).sentences, []);
    // A small difference drowned in a noisy measurement: nothing to say about it either.
    const noisy = stepTable({ to: 12, simulated, measured: firstOrder(4e-3 + 0.1e-3, 0.05) });
    assert.ok(!noisy.sentences.some(s => s.startsWith('Measured rises')), noisy.sentences.join(' | '));
});

test('a cell a target cannot give says so; the predicted column carries the units', () => {
    const table = stepTable({ to: 12, predicted: firstOrder(4e-3), simulated: firstOrder(4e-3), measured: firstOrder(4e-3, 0.005),
        ripple: { simulated: { measured: 41.2 }, measured: { reason: 'not resolved: the scope samples every 100 µs, slower than the switching' } } });
    assert.deepEqual(table.columns, ['predicted', 'simulated', 'measured']);
    const ripple = table.rows.find(r => r.id === 'ripple')!;
    assert.deepEqual(table.columns.map((c, k) => cellText(ripple, c, k === 0)), ['–', '41', 'not resolved']);
    const before = table.rows.find(r => r.id === 'before')!;
    assert.deepEqual(table.columns.map((c, k) => cellText(before, c, k === 0)), ['10.00 V', '10.00', '10.00']);
});

// #84: a settling time is only read where the noise is narrower than the 2 % band; else it is "not resolved".
const testdata = path.resolve(path.dirname(fileURLToPath(import.meta.url)), 'testdata');
const record = (name: string): StepCurve => {
    const w = parseWaveform(fs.readFileSync(path.join(testdata, name), 'utf8'));
    return { t: w.t, v: w.v, i: w.series?.find(s => /^I_/.test(s.name))?.values };
};

test('#84 settling inside the measured noise is "not resolved", and no sentence compares it', () => {
    // Noise of 0.1 V on a 2 V step: even smoothed, it is wider than the 2 % band (40 mV).
    const simulated = firstOrder(4e-3), noisy = firstOrder(4e-3, 0.1, 3);
    const m = stepMetrics(noisy, 12);
    assert.equal(m.settling.value, undefined, `settling read inside the noise: ${m.settling.value} ms`);
    assert.equal(m.settling.text, 'not resolved');
    const table = stepTable({ to: 12, simulated, measured: noisy });
    assert.equal(table.sentences.filter(x => /settles/.test(x)).length, 0, table.sentences.join(' | '));
    assert.equal(cellText(table.rows.find(r => r.id === 'settling')!, 'measured', false), 'not resolved');
});

test('#84 a quiet step that settles later still gets its settling time and its sentence', () => {
    const simulated = firstOrder(4e-3), slower = firstOrder(6e-3, 0.002, 5);
    close(stepMetrics(slower, 12).settling.value, Math.log(50) * 6, 0.6, 'settling 2 %, ms');
    const table = stepTable({ to: 12, simulated, measured: slower });
    assert.ok(table.sentences.some(x => /^Measured settles .* later than simulated/.test(x)), table.sentences.join(' | '));
});

test('#84 the V14 powered capture (Twist …0046, 15 V, 33 Ω): no settling sentence, Measured settling not resolved', () => {
    const table = stepTable({ to: 12, simulated: record('v14-capture-simulator.csv'), measured: record('v14-capture-board.csv') });
    const row = table.rows.find(r => r.id === 'settling')!;
    assert.equal(cellText(row, 'measured', false), 'not resolved');
    close(row.cells.simulated?.value, 22.6, 0.2, 'simulated settling, ms');
    assert.equal(table.sentences.filter(x => /settles/.test(x)).length, 0, table.sentences.join(' | '));
});
