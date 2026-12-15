// SPDX-License-Identifier: LGPL-2.1-only
// Plan U9: board.yaml lays out the five blocks; devicetree values fill the inspector.
import { driverRows, emptyReading } from './setup-reading.js';
import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import { BoardDefinition } from './setup-protocol.js';
import { SensorNode } from './calibration.js';
import { INSIDE_VIEW, insideLayout, insideModel, Rect } from './inside-model.js';

const board = (): BoardDefinition => ({
    name: 'TWIST', version: 'v1.4.2', overlay: 'zephyr/boards/shields/twist/twist_v1_4_2.overlay',
    default_frequency_hz: 200_000, min_frequency_hz: 50_000,
    legs: [
        { name: 'LEG1', pwm_devices: ['pwma', 'pwma'], dead_time_ns: [100, 100], modulation: 'UpDwn', pwm_pins: [12, 14], enabled: true },
        { name: 'LEG2', pwm_devices: ['pwmc', 'pwmc'], dead_time_ns: [100, 100], modulation: 'UpDwn', pwm_pins: [2, 4], enabled: true },
    ],
    sensors: Array.from({ length: 9 }, (_, i) => ({ name: `S${i}`, adc: i % 2 ? 'ADC_2' : 'ADC_1', enabled: true })),
    thresholds: [], port_ratings: {},
    description: {
        board: 'twist', label: 'Twist 1.4.2', controller: 'spin', ports: { HIGH: {}, LOW1: {}, LOW2: {} },
        inside: {
            blocks: {
                power: { label: 'Power', side: 'power', at: [0, 0] },
                measurement: { label: 'Measurement', side: 'control', at: [1, 0] },
                feeder: { label: 'Feeder', side: 'centre', at: [0.5, 0.5] },
                driver: { label: 'Driver', side: 'power', at: [0, 1] },
                controller: { label: 'Controller', side: 'control', at: [1, 1] },
            },
            signals: [['power', 'measurement', 'sensor signals'], ['measurement', 'controller', 'measurements'],
                ['controller', 'driver', 'PWM'], ['driver', 'power', 'gates']],
            ports_on: 'power', isolation: true,
        },
    },
});

test('board.yaml places the five named blocks and the clockwise signal loop', () => {
    const model = insideModel(board());
    assert.deepEqual(model.blocks.map(block => [block.id, block.label, block.at]), [
        ['power', 'Power', [0, 0]], ['measurement', 'Measurement', [1, 0]], ['feeder', 'Feeder', [0.5, 0.5]],
        ['driver', 'Driver', [0, 1]], ['controller', 'Controller', [1, 1]],
    ]);
    assert.deepEqual(model.signals.map(signal => signal[2]), ['sensor signals', 'measurements', 'PWM', 'gates']);
    assert.deepEqual(model.ports, ['HIGH', 'LOW1', 'LOW2']);
    assert.equal(model.isolation, true);
});

test('the driver inspector: the devicetree\'s timer and modulation; the settings are read from setup_routine() (V5)', () => {
    const driver = insideModel(board()).blocks.find(block => block.id === 'driver')!;
    assert.deepEqual(driver.details, [
        ['Function', 'gate drivers, both legs'], ['Timer', 'HRTIM'], ['Modulation', 'up-down'], ['Source', 'twist_v1_4_2.overlay'],
    ]);
    // A default is the devicetree's: shown with the board definition's values.
    const rows = driverRows(emptyReading(true), board());
    // Frame 18: one row for both legs while they agree; LEG1 is the phase reference.
    assert.deepEqual(rows.map(r => `${r.label}: ${r.value} (${r.origin})`), [
        'Legs: not set up (default)', 'Frequency: 200 kHz (default)', 'Dead time: 100 ns (default)', 'Phase shift LEG2: 0° (default)',
    ]);
});

test('an incomplete or dangling board description is refused', () => {
    const missing = board();
    delete missing.description.inside.blocks.driver;
    assert.throws(() => insideModel(missing), /no driver block/);
    const dangling = board();
    dangling.description.inside.signals.push(['power', 'unknown', 'bad']);
    assert.throws(() => insideModel(dangling), /unknown block/);
});

// F10 (Q182): "the lines do not align". On the fixed grid every arrow runs straight along the grid
// and starts and ends on a block's edge, and nothing leaves the view.
const onEdge = ([x, y]: [number, number], r: Rect): boolean =>
    ((x === r.x || x === r.x + r.width) && y >= r.y && y <= r.y + r.height)
    || ((y === r.y || y === r.y + r.height) && x >= r.x && x <= r.x + r.width);

test('every arrow of the inside view runs from one block edge to another, along the grid', () => {
    const layout = insideLayout(insideModel(board()));
    const rect = (id: string) => layout.blocks.find(b => b.id === id)!;
    assert.equal(layout.signals.length, 4);
    assert.equal(layout.energy.length, 4);
    for (const arrow of [...layout.signals, ...layout.energy]) {
        const name = `${arrow.from} → ${arrow.to}`;
        assert.ok(onEdge(arrow.points[0], rect(arrow.from)), `${name} starts on ${arrow.from}'s edge: ${JSON.stringify(arrow.points[0])}`);
        assert.ok(onEdge(arrow.points.at(-1)!, rect(arrow.to)), `${name} ends on ${arrow.to}'s edge: ${JSON.stringify(arrow.points.at(-1))}`);
        for (let i = 1; i < arrow.points.length; i++) {
            const [[x0, y0], [x1, y1]] = [arrow.points[i - 1], arrow.points[i]];
            assert.ok(x0 === x1 || y0 === y1, `${name} has a slanted segment`);
        }
    }
});

test('the inside view keeps its blocks apart and inside the view, and its signals clear of the feeder lines', () => {
    const layout = insideLayout(insideModel(board()));
    for (const a of layout.blocks) {
        assert.ok(a.x >= 0 && a.y >= 0 && a.x + a.width <= INSIDE_VIEW.width && a.y + a.height <= INSIDE_VIEW.height, `${a.id} is outside the view`);
        for (const b of layout.blocks.filter(other => other.id !== a.id)) {
            const apart = a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y;
            assert.ok(apart, `${a.id} overlaps ${b.id}`);
        }
    }
    const signalXs = layout.signals.flatMap(s => s.points[0][0] === s.points[1][0] ? [s.points[0][0]] : []);
    const energyXs = layout.energy.map(e => e.points[1][0]);
    assert.ok(energyXs.every(x => signalXs.every(sx => Math.abs(x - sx) >= 20)), `feeder lines ${energyXs} run on a signal ${signalXs}`);
    assert.deepEqual(layout.barrier?.[0], INSIDE_VIEW.width / 2);
});

test('#63: signals loop clockwise; energy goes from the power block to the feeder, then to the three others', () => {
    const layout = insideLayout(insideModel(board()));
    assert.deepEqual(layout.signals.map(a => `${a.from} → ${a.to}`),
        ['power → measurement', 'measurement → controller', 'controller → driver', 'driver → power']);
    assert.deepEqual(layout.energy.map(a => `${a.from} → ${a.to}`).sort(),
        ['feeder → controller', 'feeder → driver', 'feeder → measurement', 'power → feeder']);
});

test('V3 (Q185): the power block shows the output filter from board.yaml', () => {
    const b = board();
    b.description.hardware = { inductance_H: 33e-6, capacitance_F: 14.1e-6 };
    const power = insideModel(b).blocks.find(block => block.id === 'power')!;
    assert.deepEqual(power.details.find(row => row[0] === 'Output filter'), ['Output filter', 'L 33 µH · C 14.1 µF (board.yaml)']);
    // Without the hardware section, no row rather than a made-up value.
    assert.equal(insideModel(board()).blocks.find(block => block.id === 'power')!.details.some(row => row[0] === 'Output filter'), false);
});

test('V3 (Q266), W18: the measurement block draws each sensor as a tile; no board linked, the devicetree\'s', () => {
    const b = board();
    b.sensors = [
        { name: 'V_HIGH', adc: 'ADC_1', enabled: true, gain: 0.0306, offset: -0.0102 },
        { name: 'I_HIGH', adc: 'ADC_2', enabled: true, gain: 0.00533, offset: -10.5 },
        { name: 'TEMP', adc: 'ADC_3', enabled: false, gain: null, offset: null },
    ];
    const block = insideModel(b).blocks.find(block => block.id === 'measurement')!;
    assert.deepEqual(block.details.map(row => row[0]), ['Function', 'Source']);
    const sensors = block.sensors!;
    assert.deepEqual(sensors.tiles.map(t => [t.name, t.state, t.origin, t.date]), [['V_HIGH', 'core', 'Core', '--/--'], ['I_HIGH', 'core', 'Core', '--/--']]);
    assert.equal(sensors.tiles[0].hovers.gain, 'gain 0.0306 · Core default');
    assert.equal(sensors.tiles[1].hovers.offset, 'offset −10.5 · Core default');
    assert.equal(sensors.count, '0/2');
    assert.equal(sensors.hover, "Calibration: the devicetree's defaults: no board linked.\n2 sensors on ADC_1 · ADC_2 · ADC_3.");
    assert.equal(insideModel(b).blocks.find(block => block.id === 'power')!.sensors, undefined);
});

test('W9 (Q296), W18: with a board linked, each tile says the calibration it uses, read after the upload', () => {
    const b = board();
    b.sensors = [
        { name: 'V1_LOW', adc: 'ADC_1', enabled: true, gain: 0.045, offset: -92.203 },
        { name: 'V2_LOW', adc: 'ADC_2', enabled: true, gain: 0.045, offset: -92.203 },
        { name: 'V_HIGH', adc: 'ADC_1', enabled: true, gain: 0.029964, offset: 0 },
    ];
    const sensor = (over: Partial<SensorNode>): SensorNode => ({ rGain: 0.045, rOffset: -92.203, rDefaultGain: 0.045,
        rDefaultOffset: -92.203, rOrigin: 'devicetree', rDate: '', rStatus: "none stored: the devicetree's in use",
        wGain: 0.045, wOffset: -92.203, wDate: '', ...over });
    const linked = {
        V1_LOW: sensor({ rGain: 0.044219, rOffset: -87.9264, rOrigin: 'user', rDate: '2026-12-11', rStatus: 'in use' }),
        V2_LOW: sensor({ rStatus: "made for another sensor: the devicetree's in use" }),
    };
    const sensors = insideModel(b, linked).blocks.find(block => block.id === 'measurement')!.sensors!;
    assert.deepEqual(sensors.tiles.map(t => [t.name, t.state, t.origin, t.date]),
        [['V1_LOW', 'board', 'Board', '11/12'], ['V2_LOW', 'core', 'Core', '--/--'], ['V_HIGH', 'off', '—', '--/--']]);
    assert.equal(sensors.tiles[0].hovers.gain, 'gain 0.04422 · Core default 0.045');
    assert.equal(sensors.tiles[1].hovers.origin, "Made for another sensor: the devicetree's in use");
    assert.equal(sensors.count, '1/2');
    assert.match(sensors.hover, /^Calibration: the board's, read after its last upload or link\./);
    const none = insideModel(b, null).blocks.find(block => block.id === 'measurement')!.sensors!;
    assert.match(none.hover, /the board's firmware does not publish its calibration \(no Sensors group\)/);
    assert.deepEqual(none.tiles.map(t => t.state), ['core', 'core', 'core']);
});
