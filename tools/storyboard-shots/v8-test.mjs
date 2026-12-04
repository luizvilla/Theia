// SPDX-License-Identifier: LGPL-2.1-only
// V8 (#76, frame 24): the Twist plant is the board's two legs; the source and the loads are attached as the
// canvas wires them. With the real mouse and keyboard, in the Lab:
// 1. Luiz's trial (10 Ω on LOW1, 33 Ω on LOW2): the Twist's Inspector names what each leg drives, and LEG2's
//    phase shift; the plant file has a load on each leg, and the runner switches both legs.
// 2. The 33 Ω deleted, then the board's LOW2 dragged onto the 10 Ω already on LOW1: one resistor takes both
//    legs (frame 24). The Inspector says so; the plant joins both legs on Rload; the runner switches both.
// 3. Off the path: the same port twice is refused with its sentence, the load's own port moves its wire (#57),
//    Ctrl+Z undoes the share and Ctrl+Y redoes it, and the plant file follows each.
// The setup is a copy of Luiz's trial with the board's plant of today (two legs), as a setup made now has it:
//   tools/storyboard-shots/run.sh <port> <setup> v8-test.mjs <setup> [shots dir]
// Never switches power on.
import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { createRequire } from 'node:module';
import { connect, sleep, waitForWindow } from './cdp.mjs';

const [port, setup, shots = '/data/ownstudio/build/slice2/shots'] = process.argv.slice(2);
fs.mkdirSync(shots, { recursive: true });
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..');
const app = await connect(port);
const exceptions = [];
await app.send('Runtime.enable');
app.on('Runtime.exceptionThrown', e => exceptions.push(e.exceptionDetails?.exception?.description ?? e.exceptionDetails?.text));
await waitForWindow(app);
await sleep(5000);
await app.send('Page.bringToFront');
let failures = 0;
const check = (ok, line) => { if (!ok) { failures++; } console.log(`${ok ? 'ok  ' : 'FAIL'} ${line}`); return ok; };
const until = async (read, ok, ms = 8000) => { let v; for (const end = Date.now() + ms; Date.now() < end; await sleep(200)) { v = await read(); if (ok(v)) { break; } } return v; };
const shot = async name => { await sleep(400); fs.writeFileSync(path.join(shots, name), await app.screenshot()); };
const CANVAS = '#ownstudio\\.canvas', INSPECTOR = '#ownstudio\\.inspector';
const q = sel => JSON.stringify(sel);
const load = createRequire(new URL('../../app/package.json', import.meta.url))('js-yaml').load;
const yaml = () => load(fs.readFileSync(path.join(setup, 'ownstudio/setup.yaml'), 'utf8'));
/** Each wire of setup.yaml as "part>PORT", sorted. */
const wires = () => (yaml().canvas.wires ?? []).map(w => { const [b, o] = w.from.node === 'board' ? [w.from, w.to] : [w.to, w.from]; return `${o.node}>${b.port}`; }).sort().join(' ');
const plantFile = path.join(setup, 'ownstudio/plant/twist_buck.pulsim');
/** The plant's loads: each of Rload, Rstep, Rload2 → the leg outputs (L, L2) its pin 0 is wired to. */
const plantLoads = () => {
    const circuit = JSON.parse(fs.readFileSync(plantFile, 'utf8')).circuits.main;
    const name = Object.fromEntries(circuit.components.map(c => [c.id, c.name]));
    const out = {};
    for (const w of circuit.wires) {
        const ends = [w.start_connection, w.end_connection].map(e => `${name[e.component_id]}:${e.pin_index}`);
        for (const load of ['Rload', 'Rstep', 'Rload2']) {
            const other = ends.find(e => e !== `${load}:0`);
            if (ends.includes(`${load}:0`) && /^L2?:1$/.test(other)) { (out[load] ??= []).push(other.split(':')[0]); }
        }
    }
    return JSON.stringify(Object.fromEntries(Object.entries(out).sort().map(([k, v]) => [k, v.sort()])));
};
/** The runner's view of the setup as it is on disk: which legs it switches (a 0.5 ms run, no board). */
const runner = () => {
    const script = 'import json,sys\nfrom ownstudio_lab.simulation import Harness\nh = Harness(sys.argv[1])\n'
        + 'h.update("Converter", {"wVoltageRef_V": 12.0, "Mode": 1}); h.advance(0.0005)\n'
        + 'print(json.dumps([leg["leg"] for leg in h.legs if leg["active"]], separators=(",", ":"))); h.close()';
    try {
        return execFileSync(process.env.OWNSTUDIO_PYTHON || 'python3', ['-c', script, setup],
            { encoding: 'utf8', env: { ...process.env, PYTHONPATH: path.join(ROOT, 'app/python') } }).trim().split('\n').pop();
    } catch (e) {
        return `error: ${String(e.stderr ?? e).trim().split('\n').pop()}`;
    }
};
const box = sel => app.evaluate(`(() => { const e = document.querySelector(${q(sel)}); if (!e) return null; e.scrollIntoView({ block: 'nearest' });
    const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
const pointer = (type, at, button = 'left', buttons = 0) => app.send('Input.dispatchMouseEvent', { type, x: at.x, y: at.y, button, buttons, clickCount: type === 'mouseMoved' ? 0 : 1 });
const click = async at => { if (!at) { return; } await pointer('mouseMoved', at, 'none'); await sleep(100); await pointer('mousePressed', at, 'left', 1); await pointer('mouseReleased', at); await sleep(400); };
const drag = async (a, b) => {
    if (!a || !b) { return; }
    await pointer('mouseMoved', a, 'none'); await sleep(150);
    await pointer('mousePressed', a, 'left', 1);
    for (let i = 1; i <= 14; i++) { await pointer('mouseMoved', { x: a.x + (b.x - a.x) * i / 14, y: a.y + (b.y - a.y) * i / 14 }, 'left', 1); }
    await sleep(150); await pointer('mouseReleased', b); await sleep(700);
};
const KEYS = { Delete: 46, z: 90, y: 89 };
const key = async (k, modifiers = 0) => {
    for (const type of ['keyDown', 'keyUp']) {
        await app.send('Input.dispatchKeyEvent', { type, key: k, code: k.length === 1 ? `Key${k.toUpperCase()}` : k, windowsVirtualKeyCode: KEYS[k], modifiers });
    }
    await sleep(500);
};
const undo = () => key('z', 2), redo = () => key('y', 2);
const handle = (id, p) => box(`${CANVAS} .react-flow__node[data-id="${id}"] .react-flow__handle[data-handleid="${p}"]`);
const selectNode = async id => { await click(await box(`${CANVAS} .react-flow__node[data-id="${id}"] .ownstudio-node-head`)); };
const refusal = () => app.evaluate(`document.querySelector(${q(`${CANVAS} .ownstudio-canvas-refusal`)})?.textContent ?? ''`);
/** The Twist's Inspector rows: label → value. */
const rows = () => app.evaluate(`JSON.stringify(Object.fromEntries([...document.querySelectorAll(${q(`${INSPECTOR} .ownstudio-field`)})]
    .map(f => [f.dataset.fieldLabel, f.querySelector('b')?.textContent ?? ''])))`).then(JSON.parse);
const legs = async () => { await selectNode('board'); const r = await until(rows, x => x.LEG1); return `${r.LEG1} | ${r.LEG2} | ${r['Phase shift'] ?? '-'}`; };

// --- 1. Luiz's trial: a load on each leg ---------------------------------------------------------------------------
await app.clickOn('[id="shell-tab-ownstudio.left.lab"]');
await sleep(1500);
await app.evaluate(`document.querySelector('#theia-bottom-content-panel [id="shell-tab-ownstudio.canvas"]')?.click(); true`);
await until(() => app.evaluate(`!!document.querySelector(${q(`${CANVAS} .react-flow__node[data-id="board"]`)})`), v => v, 30000);
check(wires() === 'dc-source>HIGH resistor-2>LOW2 resistor>LOW1', `the trial's wiring (${wires()})`);
let l = await legs();
check(l === 'LOW1 → 10 Ω | LOW2 → 33 Ω | 0°', `the Twist's Inspector: what each leg drives, LEG2's phase shift (${l})`);
await shot('v8-trial.png');
// Nothing changed on the canvas yet: the runner writes the plant before it runs (F2), as a simulation does.
check(runner() === '[1,2]', `the runner switches both legs (${runner()})`);
check(plantLoads() === '{"Rload":["L"],"Rload2":["L2"],"Rstep":["L"]}', `  the plant: a load on each leg (${plantLoads()})`);

// --- 2. one resistor on both legs (frame 24) -------------------------------------------------------------------------
await selectNode('resistor-2');
await key('Delete');
check(await until(wires, v => v === 'dc-source>HIGH resistor>LOW1') === 'dc-source>HIGH resistor>LOW1', 'the 33 Ω deleted with its wire');
l = await legs();
check(l === 'LOW1 → 10 Ω | LOW2: no load, not switched | -', `  LEG2 has no load (${l})`);
check(await until(plantLoads, v => !v.includes('Rload2')) === '{"Rload":["L"],"Rstep":["L"]}', `  the plant lets leg 2 go (${plantLoads()})`);
await drag(await handle('board', 'LOW2'), await handle('resistor', 'in'));
const shared = 'dc-source>HIGH resistor>LOW1 resistor>LOW2';
check(await until(wires, v => v === shared) === shared, `dragged from LOW2 onto the 10 Ω: a second wire (${wires()})`);
l = await until(async () => { const r = await rows(); return `${r.LEG1} | ${r.LEG2} | ${r['Phase shift'] ?? '-'}`; }, v => v.includes('LOW2 → 10'));
check(l === 'LOW1 → 10 Ω | LOW2 → 10 Ω | 0°', `  the Inspector, as frame 24 (${l})`);
const both = '{"Rload":["L","L2"],"Rstep":["L","L2"]}';
check(await until(plantLoads, v => v === both) === both, `  the plant joins both legs on Rload (${plantLoads()})`);
check(runner() === '[1,2]', `  the runner switches both legs (${runner()})`);
await shot('v8-frame24.png');

// --- 3. off the path ---------------------------------------------------------------------------------------------------
await drag(await handle('board', 'LOW2'), await handle('resistor', 'in'));
check(wires() === shared && /already wired to LOW2/.test(await refusal()), `the same port twice is refused (${await refusal()})`);
await undo();
check(await until(wires, v => v === 'dc-source>HIGH resistor>LOW1') === 'dc-source>HIGH resistor>LOW1', 'Ctrl+Z takes the second wire away');
check(await until(plantLoads, v => v === '{"Rload":["L"],"Rstep":["L"]}') === '{"Rload":["L"],"Rstep":["L"]}', `  and the plant follows (${plantLoads()})`);
const afterUndo = await until(async () => (await rows()).LEG2, v => /no load/.test(v ?? ''));
check(/no load/.test(afterUndo ?? ''), `  and the Twist's Inspector (${afterUndo})`);
await redo();
check(await until(wires, v => v === shared) === shared, 'Ctrl+Y puts it back');
check(await until(plantLoads, v => v === both) === both, `  and the plant follows (${plantLoads()})`);
// From the load's own port, its wire moves (#57): the resistor's port to HIGH is refused, the wires stay.
await drag(await handle('resistor', 'in'), await handle('board', 'HIGH'));
check(wires() === shared && /LOW1 or LOW2/.test(await refusal()), `a load dropped on HIGH stays, with the reason (${await refusal()})`);

check(!exceptions.length, `no browser exception${exceptions.length ? `: ${exceptions.join(' | ')}` : ''}`);
console.log(failures ? `${failures} failed` : 'all passed');
app.close();
process.exit(failures ? 1 : 0);
