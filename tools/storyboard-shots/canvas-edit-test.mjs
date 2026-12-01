// SPDX-License-Identifier: LGPL-2.1-only
// #57: parts and wires are deleted, wires moved to another port, and every step undone and redone,
// with the mouse and the keyboard, in Design, Code and Lab. Run it on a throwaway setup whose canvas
// holds a source on HIGH, a resistor on LOW1 and one on LOW2, and two spare resistors (Luiz's trial):
//   tools/storyboard-shots/run.sh <port> <setup> tools/storyboard-shots/canvas-edit-test.mjs <setup>
import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { createRequire } from 'node:module';
import { chooseMenu, connect, sleep, waitForWindow } from './cdp.mjs';

const [port, setup] = process.argv.slice(2);
const app = await connect(port);
await waitForWindow(app);
await sleep(5000);
await app.send('Page.bringToFront');
let failures = 0;
const check = (ok, line) => { if (!ok) { failures++; } console.log(`${ok ? 'ok  ' : 'FAIL'} ${line}`); };
const until = async (read, ok, ms = 6000) => { let v; for (const end = Date.now() + ms; Date.now() < end; await sleep(150)) { v = await read(); if (ok(v)) { break; } } return v; };
const CANVAS = '#ownstudio\\.canvas';
const q = sel => JSON.stringify(`${CANVAS} ${sel}`);
const nodes = () => app.evaluate(`document.querySelectorAll(${q('.react-flow__node')}).length`);
const edges = () => app.evaluate(`document.querySelectorAll(${q('.react-flow__edge')}).length`);
const refusal = () => app.evaluate(`document.querySelector(${q('.ownstudio-canvas-refusal')})?.textContent ?? ''`);
const openLow2 = () => app.evaluate(`!!document.querySelector(${q('.ownstudio-port-open')})`);
const yaml = () => fs.readFileSync(path.join(setup, 'ownstudio/setup.yaml'), 'utf8');
const load = createRequire(new URL('../../app/package.json', import.meta.url))('js-yaml').load;
/** Each wire of setup.yaml as "part>PORT". */
const wireList = () => ((load(yaml()).canvas.wires) ?? []).map(w => { const [b, o] = w.from.node === 'board' ? [w.from, w.to] : [w.to, w.from]; return `${o.node}>${b.port}`; });
const wires = () => wireList().sort().join(' ');
const on = (...want) => wireList().some(w => want.includes(w));
const key = async (k, modifiers = 0) => {
    const code = { Delete: 46, Backspace: 8, z: 90, y: 89 }[k];
    for (const type of ['keyDown', 'keyUp']) {
        await app.send('Input.dispatchKeyEvent', { type, key: k, code: k.length === 1 ? `Key${k.toUpperCase()}` : k, windowsVirtualKeyCode: code, modifiers });
    }
    await sleep(500);
};
const undo = () => key('z', 2), redo = () => key('y', 2);
const box = sel => app.evaluate(`(() => { const e = document.querySelector(${q(sel)}); if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
const pointer = (type, at, button = 'left', buttons = 0) => app.send('Input.dispatchMouseEvent', { type, x: at.x, y: at.y, button, buttons, clickCount: type === 'mouseMoved' ? 0 : 1 });
const click = async (at, button = 'left') => { await pointer('mouseMoved', at, 'none'); await sleep(120); await pointer('mousePressed', at, button, 1); await pointer('mouseReleased', at, button); await sleep(400); };
const drag = async (a, b) => {
    await pointer('mouseMoved', a, 'none'); await sleep(150);
    await pointer('mousePressed', a, 'left', 1);
    for (let i = 1; i <= 14; i++) { await pointer('mouseMoved', { x: a.x + (b.x - a.x) * i / 14, y: a.y + (b.y - a.y) * i / 14 }, 'left', 1); }
    await sleep(150); await pointer('mouseReleased', b); await sleep(600);
};
const head = async id => app.evaluate(`(() => { const e = document.querySelector(${q(`.react-flow__node[data-id="ID"] .ownstudio-node-head`)}.replace('ID', ${JSON.stringify(id)})); if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
const handle = (id, p) => box(`.react-flow__node[data-id="${id}"] .react-flow__handle[data-handleid="${p}"]`);
/** A point on a wire, away from the ports. */
const onWire = i => app.evaluate(`(() => { const p = document.querySelectorAll(${q('.react-flow__edge-path')})[${i}]; if (!p) return null;
    const at = p.getPointAtLength(p.getTotalLength() * 0.45), m = p.getScreenCTM(); return { x: at.x * m.a + at.y * m.c + m.e, y: at.x * m.b + at.y * m.d + m.f }; })()`);
const workbench = async id => {
    if (await app.evaluate('document.body.dataset.ownstudioWorkbench') === id) { return; }
    await app.clickOn(id === 'code' ? '[id="shell-tab-explorer-view-container"]' : `[id="shell-tab-ownstudio.left.${id}"]`);
    await sleep(1500);
};
const git = (...args) => execFileSync('git', ['-C', setup, ...args], { encoding: 'utf8' }).trim();
const spare = () => app.evaluate(`[...document.querySelectorAll(${q('.react-flow__node')})].map(e => e.dataset.id).filter(id => id.startsWith('resistor'))`);

if (!await app.evaluate(`!!document.querySelector(${q('.ownstudio-canvas')})?.getClientRects().length`)) {
    await app.clickOn('#theia-bottom-content-panel [id="shell-tab-ownstudio.canvas"]');
    await sleep(800);
}
const start = { nodes: await nodes(), edges: await edges(), wires: wires(), control: fs.readFileSync(path.join(setup, 'src/control.cpp'), 'utf8') };
console.log(JSON.stringify({ nodes: start.nodes, edges: start.edges, wires: start.wires, resistors: await spare() }));
const free = (await spare()).filter(id => !wireList().some(w => w.startsWith(`${id}>`)));
const load1 = wireList().find(w => w.endsWith('>LOW1')).split('>')[0];
check(!await openLow2(), 'LOW2 is filled once wired');

for (const bench of ['code', 'design', 'lab']) {
    await workbench(bench);
    // 1. A spare resistor leaves with the Delete key, comes back, leaves again.
    const n = await nodes(), e = await edges();
    await click(await head(free[0]));
    await key('Delete');
    check(await until(nodes, v => v === n - 1) === n - 1, `${bench}: Delete removes the selected resistor`);
    await undo();
    check(await until(nodes, v => v === n) === n, `${bench}: Ctrl+Z brings it back`);
    await redo();
    check(await until(nodes, v => v === n - 1) === n - 1, `${bench}: Ctrl+Y removes it again`);
    await undo();
    // 2. By right click.
    await click(await head(free[1]), 'right');
    await click(await box('.ownstudio-canvas-menu button'));
    check(await until(nodes, v => v === n - 1) === n - 1, `${bench}: right click › Delete removes a part`);
    await chooseMenu(app, 'Edit', 'Undo');
    check(await until(nodes, v => v === n) === n, `${bench}: Edit › Undo brings it back`);
    // 3. The board stays.
    await click(await head('board'));
    await key('Delete');
    check(await nodes() === n && /one board/.test(await refusal()), `${bench}: the board cannot be deleted, and the canvas says so`);
    // 4. A wire leaves, and comes back.
    const before = wires();
    await click(await onWire(wireList().findIndex(w => w === `${load1}>LOW1`)));
    await key('Delete');
    check(await until(edges, v => v === e - 1) === e - 1 && await nodes() === n, `${bench}: Delete removes the selected wire alone`);
    await undo();
    check(await until(edges, v => v === e) === e, `${bench}: Ctrl+Z brings the wire back`);
    await until(wires, v => v === before);
    // 5. The load on LOW1 moves to LOW2 by its own port, and back.
    const at = p => until(async () => on(`${load1}>${p}`), v => v);
    await drag(await handle(load1, 'in'), await handle('board', 'LOW2'));
    check(await at('LOW2') && await edges() === e, `${bench}: ${load1}'s wire moves to LOW2`);
    await undo();
    check(await at('LOW1'), `${bench}: Ctrl+Z moves it back`);
    // 6. The same by the end of its wire (just outside the board's port); a refused port keeps the wire.
    const l1 = await handle('board', 'LOW1'), l2 = await handle('board', 'LOW2'), high = await handle('board', 'HIGH');
    const end = { x: l1.x + 14, y: l1.y };
    await drag(end, l2);
    check(await at('LOW2') && await edges() === e, `${bench}: dragging the wire's end moves it to LOW2`);
    await undo();
    await at('LOW1');
    await drag(end, high);
    check(on(`${load1}>LOW1`) && await edges() === e && /LOW1 or LOW2/.test(await refusal()), `${bench}: dropped on HIGH it stays, with a reason`);
    await drag(end, { x: l1.x + 70, y: l1.y - 8 });
    check(on(`${load1}>LOW1`) && await edges() === e, `${bench}: dropped on nothing it stays`);
    // 7. Move a part, undo.
    const where = await head(free[0]);
    await drag(where, { x: where.x + 40, y: where.y - 20 });
    const there = await head(free[0]);
    await undo();
    const again = await head(free[0]);
    check(Math.abs(there.x - where.x - 40) < 6 && Math.abs(again.x - where.x) < 2, `${bench}: a move is undone (${Math.round(where.x)} → ${Math.round(there.x)} → ${Math.round(again.x)})`);
    check(await nodes() === start.nodes && await edges() === start.edges, `${bench}: ends as it started`);
}

// 8. Ctrl+Z on the canvas with nothing left never changes a file; one in the editor never changes the canvas.
await workbench('code');
await click(await head(free[0]));
for (let i = 0; i < 12; i++) { await undo(); }
check(fs.readFileSync(path.join(setup, 'src/control.cpp'), 'utf8') === start.control, 'undo on the canvas leaves control.cpp alone');
check(await nodes() === start.nodes && wires() === start.wires, 'undo stops at the canvas as it was opened');

// 9. Design: L is undone from the sheet, not from the canvas.
await workbench('design');
await sleep(3000);
const L = () => app.evaluate(`document.querySelector('[data-field="L"] input.ownstudio-number')?.value ?? ''`);
if (await L()) {
    const was = await L();
    await app.evaluate(`document.querySelector('[data-field="L"] input.ownstudio-number').focus()`);
    const r = await app.evaluate(`(() => { const r = document.querySelector('[data-field="L"] input[type=range]').getBoundingClientRect(); return { x: r.x, y: r.y + r.height / 2, w: r.width }; })()`);
    await click({ x: r.x + r.w * 0.8, y: r.y });
    await sleep(2500);
    const set = await L();
    await click(await head(free[0]));
    await undo();
    check(await L() === set, `Ctrl+Z on the canvas leaves L alone (${set})`);
    await app.evaluate(`document.querySelector('[data-field="L"] input[type=range]').focus()`);
    await undo();
    check(await until(L, v => v === was) === was, `Ctrl+Z on the sheet puts L back (${was} → ${set} → ${await L()})`);
    await redo();
    check(await until(L, v => v === set) === set, 'Ctrl+Y on the sheet sets it again');
    await undo();
} else { check(false, 'the output filter sheet shows L'); }
// 10. Two spare resistors really leave, and the history says so.
await workbench('code');
for (const id of free.slice(0, 2)) { await click(await head(id)); await key('Delete'); }
check(await until(nodes, v => v === start.nodes - 2) === start.nodes - 2, 'the two spare resistors are gone');
await sleep(12000);
const log = git('log', '-6', '--format=%s');
check(/Resistor deleted; Resistor deleted/.test(log), `the timeline says so: ${log.split('\n')[0]}`);
check(git('status', '--porcelain', '--', 'ownstudio') === '', 'the setup is clean');
fs.writeFileSync('/data/ownstudio/build/fixes/canvas-edit.png', await app.screenshot());
console.log(failures ? `${failures} failed` : 'all passed');
app.close();
process.exit(failures ? 1 : 0);
