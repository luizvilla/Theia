// SPDX-License-Identifier: LGPL-2.1-only
// V12 (frame 25): the canvas chooses TWIST's drawing and fills its labels; a canvas without a template says so.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Canvas } from './canvas-model.js';
import { chooseWiring, fillWiring, wiringPlaceholders } from './wiring.js';

const WIRING = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../../../boards/twist/wiring');
const nodes: Canvas['nodes'] = [{ id: 'board', part: 'twist' }, { id: 'src', part: 'dc-source', values: { voltage: 24, limit: 2.5 } },
    { id: 'r1', part: 'resistor', values: { ohm: 10 } }, { id: 'r2', part: 'resistor', values: { ohm: 4.7 } }];
const wire = (port: string, node: string) => ({ from: { node: 'board', port }, to: { node, port: node === 'src' ? 'out' : 'in' } });
const canvas = (...wires: ReturnType<typeof wire>[]): Canvas => ({ nodes, wires });

test('the canvas chooses the drawing: one leg, two legs sharing a load, a load on each leg', () => {
    const one = chooseWiring(canvas(wire('HIGH', 'src'), wire('LOW1', 'r1')));
    assert.deepEqual(one, { ok: true, wiring: { template: 'buck_single_leg', title: 'buck, single leg',
        labels: { supply: '24 V', limit: '2.5 A', load: '10 Ω on LOW1' } } });
    const two = chooseWiring(canvas(wire('HIGH', 'src'), wire('LOW2', 'r2')));
    assert.equal(two.ok && two.wiring.labels.load, '4.7 Ω on LOW2');
    const shared = chooseWiring(canvas(wire('HIGH', 'src'), wire('LOW1', 'r1'), wire('LOW2', 'r1')));
    assert.deepEqual(shared.ok && [shared.wiring.template, shared.wiring.labels.load], ['buck_shared_load', '10 Ω on LOW1 and LOW2']);
    const each = chooseWiring(canvas(wire('HIGH', 'src'), wire('LOW1', 'r1'), wire('LOW2', 'r2')));
    assert.deepEqual(each.ok && [each.wiring.template, each.wiring.labels.load1, each.wiring.labels.load2], ['buck_independent', '10 Ω on LOW1', '4.7 Ω on LOW2']);
    // A part left at its default shows the default, as the canvas does.
    const plain = chooseWiring({ nodes: [{ id: 'board', part: 'twist' }, { id: 'src', part: 'dc-source' }, { id: 'r1', part: 'resistor' }],
        wires: [wire('HIGH', 'src'), wire('LOW1', 'r1')] });
    assert.deepEqual(plain.ok && plain.wiring.labels, { supply: '30 V', limit: '1 A', load: '33 Ω on LOW1' });
});

test('a canvas without a template says so', () => {
    assert.deepEqual(chooseWiring({ nodes: [], wires: [] }), { ok: false, reason: 'No wiring diagram: the canvas has no board.' });
    assert.deepEqual(chooseWiring(canvas(wire('LOW1', 'r1'))), { ok: false, reason: 'No wiring diagram yet: wire a DC source to HIGH.' });
    assert.deepEqual(chooseWiring(canvas(wire('HIGH', 'src'))), { ok: false, reason: 'No wiring diagram yet: wire a load to LOW1 or LOW2.' });
});

test('each template shows the labels its canvas fills, and filling leaves the drawing as it is', () => {
    const cases: [string, Canvas][] = [
        ['buck_single_leg', canvas(wire('HIGH', 'src'), wire('LOW1', 'r1'))],
        ['buck_shared_load', canvas(wire('HIGH', 'src'), wire('LOW1', 'r1'), wire('LOW2', 'r1'))],
        ['buck_independent', canvas(wire('HIGH', 'src'), wire('LOW1', 'r1'), wire('LOW2', 'r2'))],
    ];
    for (const [template, c] of cases) {
        const choice = chooseWiring(c);
        assert.ok(choice.ok && choice.wiring.template === template);
        const xml = fs.readFileSync(path.join(WIRING, `${template}.drawio`), 'utf8');
        assert.deepEqual(wiringPlaceholders(xml).sort(), Object.keys(choice.wiring.labels).sort(), template);
        const filled = fillWiring(xml, { ...choice.wiring.labels, load: 'R & "Q" <1>' });
        assert.match(filled, /<object [^>]*load="R &amp; &quot;Q&quot; &lt;1&gt;"[^>]*id="0">/);
        // Only the root cell's line changed.
        const [a, b] = [xml.split('\n'), filled.split('\n')];
        assert.equal(a.length, b.length);
        assert.equal(a.filter((line, k) => line !== b[k]).length, 1, template);
        assert.ok(!/math="1"/.test(xml), `${template}: draw.io's math needs the network`);
    }
});
