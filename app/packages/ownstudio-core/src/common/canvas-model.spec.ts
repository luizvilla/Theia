// SPDX-License-Identifier: LGPL-2.1-only
// Plan U8: the first topology rules of the setup canvas (SPEC §6, Q82).
import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import { Canvas, CanvasHistory, addPart, applyChange, connect, removePart, removeWire, canAdd, canConnect, normaliseCanvas, simulationMissing, withBenchSourceAndLoad, legRows } from './canvas-model.js';

const setup = (): Canvas => ({
    nodes: [
        { id: 'board', part: 'twist' },
        { id: 'dc-source', part: 'dc-source' },
        { id: 'resistor', part: 'resistor' },
        { id: 'resistor-2', part: 'resistor' },
    ],
    wires: [],
});
const reason = (v: ReturnType<typeof canConnect>) => (v.ok ? '' : v.reason);

test('source on HIGH and loads on LOW1 and LOW2 are allowed', () => {
    const c = setup();
    assert.ok(canConnect(c, { node: 'dc-source', port: 'out' }, { node: 'board', port: 'HIGH' }).ok);
    assert.ok(canConnect(c, { node: 'board', port: 'LOW1' }, { node: 'resistor', port: 'in' }).ok);
    assert.ok(canConnect(c, { node: 'resistor-2', port: 'in' }, { node: 'board', port: 'LOW2' }).ok);
});

test('source–Twist–source is refused with a reason', () => {
    const c = setup();
    assert.equal(reason(canConnect(c, { node: 'dc-source', port: 'out' }, { node: 'board', port: 'LOW1' })),
        'A source can only connect to HIGH. LOW1 and LOW2 take loads.');
    assert.equal(canAdd(c, 'dc-source').ok, false);
    assert.equal((canAdd(c, 'dc-source') as { reason: string }).reason, 'A setup has one source, on HIGH.');
});

test('load–Twist–load on HIGH is refused with a reason', () => {
    const c = setup();
    assert.equal(reason(canConnect(c, { node: 'resistor', port: 'in' }, { node: 'board', port: 'HIGH' })),
        'A load can only connect to LOW1 or LOW2. HIGH takes the source.');
});

test('parts connect only through the board, once each; HIGH takes one source', () => {
    const c = setup();
    assert.match(reason(canConnect(c, { node: 'dc-source', port: 'out' }, { node: 'resistor', port: 'in' })), /through the board/);
    c.wires.push({ from: { node: 'resistor', port: 'in' }, to: { node: 'board', port: 'LOW1' } });
    assert.equal(reason(canConnect(c, { node: 'resistor', port: 'in' }, { node: 'board', port: 'LOW1' })), 'That part is already wired to LOW1.');
    // V8 (Q269, frame 24): one resistor may take LOW1 and LOW2, both legs sharing it; then it has both.
    assert.ok(canConnect(c, { node: 'resistor', port: 'in' }, { node: 'board', port: 'LOW2' }).ok);
    c.wires.push({ from: { node: 'board', port: 'LOW2' }, to: { node: 'resistor', port: 'in' } });
    assert.equal(reason(canConnect(c, { node: 'resistor', port: 'in' }, { node: 'board', port: 'LOW2' })), 'That part is already wired to LOW2.');
    c.wires.pop();
    // LOW1 may take a second load (LOW2 may share it: SPEC §6).
    assert.ok(canConnect(c, { node: 'resistor-2', port: 'in' }, { node: 'board', port: 'LOW1' }).ok);
    c.nodes.push({ id: 'dc-source-2', part: 'dc-source' });
    c.wires.push({ from: { node: 'dc-source', port: 'out' }, to: { node: 'board', port: 'HIGH' } });
    assert.match(reason(canConnect(c, { node: 'dc-source-2', port: 'out' }, { node: 'board', port: 'HIGH' })), /already has its source/);
    assert.equal(reason(canConnect(c, { node: 'dc-source', port: 'out' }, { node: 'board', port: 'LOW1' })),
        'A source can only connect to HIGH. LOW1 and LOW2 take loads.');
});

test('one board; adding a part gives it an id, a place and its default values', () => {
    const c: Canvas = { nodes: [{ id: 'board', part: 'twist' }], wires: [] };
    assert.equal((canAdd(c, 'twist') as { reason: string }).reason, 'A setup has one board.');
    const r1 = addPart(c, 'resistor', 410.4, 80) as { canvas: Canvas };
    const r2 = addPart(r1.canvas, 'resistor', 410, 200) as { canvas: Canvas };
    assert.deepEqual(r2.canvas.nodes.slice(1), [
        { id: 'resistor', part: 'resistor', x: 410, y: 80, values: { ohm: 33, watt: 5 } },
        { id: 'resistor-2', part: 'resistor', x: 410, y: 200, values: { ohm: 33, watt: 5 } },
    ]);
    assert.deepEqual(addPart(c, 'flux-capacitor', 0, 0), { reason: 'flux-capacitor is not a part OwnStudio knows.' });
});

test('capture and monitor probes survive canvas normalisation', () => {
    const probes = [{ kind: 'capture' as const, label: 'V_LOW1', object: 'Measurements/rV1Low_V', unit: 'V' }];
    assert.deepEqual(normaliseCanvas({ nodes: [], wires: [], probes }).probes, probes);
});

test('F3: simulation needs a source wired to HIGH and a load wired to LOW1, and says which is missing', () => {
    const twist: Canvas = { nodes: [{ id: 'board', part: 'twist' }], wires: [] };
    assert.equal(simulationMissing(twist), 'Add a source on HIGH and a load on LOW1 to simulate.');
    const placed: Canvas = { ...twist, nodes: [...twist.nodes, { id: 'dc-source', part: 'dc-source' }, { id: 'resistor', part: 'resistor' }] };
    assert.equal(simulationMissing(placed), 'Add a source on HIGH and a load on LOW1 to simulate.', 'placed but not wired');
    const source: Canvas = { ...placed, wires: [{ from: { node: 'dc-source', port: 'out' }, to: { node: 'board', port: 'HIGH' } }] };
    assert.equal(simulationMissing(source), 'Add a load on LOW1 to simulate.');
    const both: Canvas = { ...source, wires: [...source.wires, { from: { node: 'board', port: 'LOW1' }, to: { node: 'resistor', port: 'in' } }] };
    assert.equal(simulationMissing(both), undefined);
});

test('F3: the bench shortcut adds 30 V on HIGH and 33 Ω on LOW1, wiring parts already placed', () => {
    const spot = () => ({ x: 0, y: 0 });
    const fresh = withBenchSourceAndLoad({ nodes: [{ id: 'board', part: 'twist' }], wires: [] }, spot);
    assert.equal(simulationMissing(fresh), undefined);
    assert.deepEqual(fresh.nodes.map(n => [n.part, n.values]), [
        ['twist', undefined], ['dc-source', { voltage: 30, limit: 1 }], ['resistor', { ohm: 33, watt: 5 }]]);

    // A source the user placed and set to 24 V is wired, not replaced; a second run changes nothing.
    const placed: Canvas = { nodes: [{ id: 'board', part: 'twist' }, { id: 'dc-source', part: 'dc-source', values: { voltage: 24 } }], wires: [] };
    const wired = withBenchSourceAndLoad(placed, spot);
    assert.equal(wired.nodes.filter(n => n.part === 'dc-source').length, 1);
    assert.equal(wired.nodes.find(n => n.part === 'dc-source')!.values!.voltage, 24);
    assert.equal(simulationMissing(wired), undefined);
    assert.deepEqual(withBenchSourceAndLoad(wired, spot), wired);
});

const benchWired = (): Canvas => ({ ...setup(), wires: [
    { from: { node: 'dc-source', port: 'out' }, to: { node: 'board', port: 'HIGH' } },
    { from: { node: 'board', port: 'LOW1' }, to: { node: 'resistor', port: 'in' } },
    { from: { node: 'board', port: 'LOW2' }, to: { node: 'resistor-2', port: 'in' } },
] });
const canvasOf = (r: { canvas: Canvas } | { reason: string }): Canvas => { assert.ok('canvas' in r, JSON.stringify(r)); return r.canvas; };

test('#57: a part leaves with its wires, a wire leaves alone, the board stays', () => {
    const c = benchWired();
    const less = canvasOf(removePart(c, 'resistor'));
    assert.deepEqual(less.nodes.map(n => n.id), ['board', 'dc-source', 'resistor-2']);
    assert.deepEqual(less.wires, [c.wires[0], c.wires[2]]);
    assert.match((removePart(c, 'board') as { reason: string }).reason, /one board/);
    // A wire is the same wire read from either end.
    assert.deepEqual(removeWire(c, { from: c.wires[1].to, to: c.wires[1].from }).wires, [c.wires[0], c.wires[2]]);
});

test('#57: a wired part moves to another port, by its own port or by the end of its wire; a refusal keeps the wire', () => {
    const c = benchWired();
    const byPart = connect(c, { node: 'resistor', port: 'in' }, { node: 'board', port: 'LOW2' });
    assert.deepEqual(canvasOf(byPart).wires[1], { from: { node: 'resistor', port: 'in' }, to: { node: 'board', port: 'LOW2' } });
    assert.equal(canvasOf(byPart).wires.length, 3);
    const free = canvasOf(removePart(c, 'resistor-2'));
    const other = { ...free, nodes: [...free.nodes, { id: 'r3', part: 'resistor' }] };
    const byEnd = canvasOf(connect(other, { node: 'board', port: 'LOW1' }, { node: 'r3', port: 'in' }, other.wires[1]));
    assert.deepEqual(byEnd.wires[1], { from: { node: 'board', port: 'LOW1' }, to: { node: 'r3', port: 'in' } });
    assert.match((connect(c, { node: 'board', port: 'HIGH' }, { node: 'resistor', port: 'in' }, c.wires[1]) as { reason: string }).reason, /LOW1 or LOW2/);
    // Dropped where it was: nothing changed.
    assert.equal(canvasOf(connect(c, c.wires[1].from, c.wires[1].to)), c);
});

test('V8 (frame 24): dragged from the board\'s LOW2 onto the load on LOW1, a second wire joins them; from the load\'s port, its wire moves', () => {
    const c = benchWired();
    const load1 = c.wires[1].from.node === 'board' ? c.wires[1].to.node : c.wires[1].from.node;
    const low1 = c.wires.findIndex(w => [w.from, w.to].some(e => e.node === 'board' && e.port === 'LOW1'));
    const free = (removeWire(c, c.wires.find(w => [w.from, w.to].some(e => e.node === 'board' && e.port === 'LOW2'))!));
    const shared = canvasOf(connect(free, { node: 'board', port: 'LOW2' }, { node: load1, port: 'in' }));
    assert.equal(shared.wires.length, free.wires.length + 1, 'a wire is added');
    assert.deepEqual(shared.wires[low1], free.wires[low1], 'LOW1 keeps its wire');
    const moved = canvasOf(connect(free, { node: load1, port: 'in' }, { node: 'board', port: 'LOW2' }));
    assert.equal(moved.wires.length, free.wires.length, 'from the part, its wire moves (#57)');
});

test('#57: undo and redo walk back and forth through add, wire, move, value, delete', () => {
    const history = new CanvasHistory();
    const states: Canvas[] = [{ nodes: [{ id: 'board', part: 'twist', x: 0, y: 0, values: { inductance_H: 33e-6 } }], wires: [] }];
    const step = (next: Canvas, summary: string) => { history.record({ from: states[states.length - 1], to: next, summary }); states.push(next); };
    step(canvasOf(addPart(states[0], 'resistor', 10, 10)), 'Resistor added');
    step(canvasOf(connect(states[1], { node: 'board', port: 'LOW1' }, { node: 'resistor', port: 'in' })), 'wired');
    step({ ...states[2], nodes: states[2].nodes.map(n => n.id === 'resistor' ? { ...n, x: 50 } : n) }, 'moved');
    step({ ...states[3], nodes: states[3].nodes.map(n => n.id === 'board' ? { ...n, values: { inductance_H: 47e-6 } } : n) }, 'L');
    step(canvasOf(removePart(states[4], 'resistor')), 'Resistor deleted');
    let now = states[5];
    for (let i = 4; i >= 0; i--) { now = canvasOf(history.undo(now) as { canvas: Canvas }); assert.deepEqual(now, states[i], `undo to ${i}`); }
    assert.equal(history.undo(now), undefined);
    for (let i = 1; i <= 5; i++) { now = canvasOf(history.redo(now) as { canvas: Canvas }); assert.deepEqual(now, states[i], `redo to ${i}`); }
    assert.equal(history.redo(now), undefined);
});

test('#57: undo touches only its own change, and says so when a port was taken meanwhile', () => {
    const c = benchWired();
    const moved = { ...c, nodes: c.nodes.map(n => n.id === 'resistor' ? { ...n, x: 99, values: { ohm: 33 } } : n) };
    // PulsimGui changed the value after the move: undoing the move keeps 10 ohm.
    const saved = { ...moved, nodes: moved.nodes.map(n => n.id === 'resistor' ? { ...n, values: { ohm: 10 } } : n) };
    const back = canvasOf(applyChange(saved, moved, { ...moved, nodes: moved.nodes.map(n => n.id === 'resistor' ? { ...n, x: 5 } : n) }));
    assert.deepEqual(back.nodes.find(n => n.id === 'resistor'), { id: 'resistor', part: 'resistor', x: 5, values: { ohm: 10 } });
    // A source's wire was undone while another source took HIGH.
    const without = removeWire(c, c.wires[0]);
    const taken = { ...without, nodes: [...without.nodes, { id: 's2', part: 'dc-source' }], wires: [...without.wires, { from: { node: 's2', port: 'out' }, to: { node: 'board', port: 'HIGH' } }] };
    assert.match((applyChange(taken, without, c) as { reason: string }).reason, /HIGH already has its source/);
});

test('V8 (frame 24): one resistor on LOW1 and LOW2 is both legs; a load on each leg is both legs too', () => {
    const c = setup();
    c.wires.push({ from: { node: 'dc-source', port: 'out' }, to: { node: 'board', port: 'HIGH' } });
    c.nodes.find(n => n.id === 'resistor')!.values = { ohm: 10 };
    c.wires.push({ from: { node: 'board', port: 'LOW2' }, to: { node: 'resistor', port: 'in' } });
    assert.equal(simulationMissing(c), undefined, 'a load on LOW2 alone simulates (leg 2)');
    assert.deepEqual(legRows(c), [['LEG1', 'LOW1: no load, not switched'], ['LEG2', 'LOW2 → 10 Ω']]);
    c.wires.push({ from: { node: 'resistor', port: 'in' }, to: { node: 'board', port: 'LOW1' } });
    assert.equal(simulationMissing(c), undefined);
    assert.deepEqual(legRows(c, 180), [['LEG1', 'LOW1 → 10 Ω'], ['LEG2', 'LOW2 → 10 Ω'], ['Phase shift', '180°']]);
    // A second resistor on LOW2 instead (Luiz's trial): each leg its own load, both switched.
    c.wires.splice(1, 1);
    c.wires.push({ from: { node: 'board', port: 'LOW2' }, to: { node: 'resistor-2', port: 'in' } });
    assert.equal(simulationMissing(c), undefined);
    assert.deepEqual(legRows(c, 0), [['LEG1', 'LOW1 → 10 Ω'], ['LEG2', 'LOW2 → 33 Ω'], ['Phase shift', '0°']]);
});
