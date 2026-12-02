// SPDX-License-Identifier: LGPL-2.1-only
// V1 (#69, frames 21, 23): the predicted step on the Control loop sheet and in the Lab.
//   OWNSTUDIO_STORYBOARD_BOARD=1 tools/storyboard-shots/run.sh <port> <setup> predicted-step-test.mjs <setup> [shots dir]
// The setup's ownstudio/design/control_loop.py may be one copied before V1: the sheet must then say it has no
// step (and nothing throws); the test then copies the board's sheet in, as a setup made today has it.
// 1. Control loop sheet: the step is drawn with rise/overshoot/settling/peak current; dragging Kp with the mouse
//    moves it; trying a gain never writes control.cpp.
// 2. Lab: a capture on the fake Twist files Kp and Ti; its result has the dashed "Predicted V_LOW1_V" series,
//    and the note names the run's conditions and gains.
// 3. "Simulate at these conditions": the twin plot has the predicted line too, at the board record's conditions.
// Never switches real power on: the board is the storyboard's fake Twist.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { connect, waitForWindow, sleep } from './cdp.mjs';

const [port, setup, shots = '/data/ownstudio/build/slice2/shots'] = process.argv.slice(2);
fs.mkdirSync(shots, { recursive: true });
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..');
const app = await connect(port);
const exceptions = [];
await app.send('Runtime.enable');
app.on('Runtime.exceptionThrown', e => exceptions.push(e.exceptionDetails?.exception?.description ?? e.exceptionDetails?.text));
await waitForWindow(app);
await sleep(2500);
let failures = 0;
const check = (ok, line) => { if (!ok) { failures++; } console.log(`${ok ? 'ok  ' : 'FAIL'} ${line}`); return ok; };
const waitFor = async (expression, timeout = 15000) => {
    for (const end = Date.now() + timeout; Date.now() < end; await sleep(50)) {
        const value = await app.evaluate(expression).catch(() => undefined);
        if (value) { return value; }
    }
    return undefined;
};
const shot = async name => { await sleep(400); fs.writeFileSync(path.join(shots, name), await app.screenshot()); };
const git = (...args) => execFileSync('git', ['-C', setup, ...args], { encoding: 'utf8' }).trim();
const sheetFile = path.join(setup, 'ownstudio/design/control_loop.py');
const control = path.join(setup, 'src/control.cpp');

// --- 1. the sheet -----------------------------------------------------------------------------------------
await app.clickOn('[id="shell-tab-ownstudio.left.design"]');
await waitFor(`!!document.querySelector('.ownstudio-sheet-item[data-sheet="control_loop"]')`);
await app.clickOn('.ownstudio-sheet-item[data-sheet="control_loop"]');
const state = `document.querySelector('[data-predicted-step]')?.dataset.predictedStep`;
const old = !fs.readFileSync(sheetFile, 'utf8').includes('predicted_step');
if (old) {
    check(await waitFor(`(${state}) === 'missing'`), 'a sheet copied before V1 says it has no step');
    fs.copyFileSync(path.join(root, 'boards/twist/design/control_loop.py'), sheetFile);
    git('add', sheetFile);
    git('-c', 'user.name=test', '-c', 'user.email=test@example.invalid', 'commit', '-qm', 'test: the board\'s V1 sheet');
    await app.clickOn('.ownstudio-sheet-item[data-sheet="output_filter"]');
    await sleep(500);
    await app.clickOn('.ownstudio-sheet-item[data-sheet="control_loop"]');
}
check(await waitFor(`(${state}) === 'shown'`, 20000), 'the Control loop sheet draws the predicted step');
const chips = await app.evaluate(`['rise', 'overshoot', 'settling', 'peak_current'].map(k => document.querySelector('[data-result="' + k + '"]')?.textContent ?? '')`);
check(chips.every(Boolean) && /ms/.test(chips[0]), `with its numbers: ${chips.join(' · ')}`);
const drawn = await app.evaluate(`(() => { const l = document.querySelector('.ownstudio-predicted-step polyline.os-trace-predicted');
    const b = l?.getBoundingClientRect(); return l && { points: l.getAttribute('points').split(' ').length, w: b.width, h: b.height,
    stroke: getComputedStyle(l).stroke, dash: l.getAttribute('stroke-dasharray') }; })()`);
check(drawn && drawn.points > 500 && drawn.w > 200 && drawn.h > 20 && drawn.dash, `drawn dashed on screen: ${JSON.stringify(drawn)}`);
const rise = `Number(document.querySelector('[data-predicted-step="shown"]')?.dataset.riseMs)`;
const riseBefore = await app.evaluate(rise);
const cppBefore = fs.readFileSync(control, 'utf8');
await app.evaluate(`document.querySelector('[data-field="kp"] input[type=range]')?.scrollIntoView({ block: 'center' }); true`);
await sleep(300);
await shot('v1-sheet-before.png');
const box = await app.evaluate(`(() => { const r = document.querySelector('[data-field="kp"] input[type=range]').getBoundingClientRect();
    const i = document.querySelector('[data-field="kp"] input[type=range]'); return { x: r.x, y: r.y + r.height / 2, w: r.width, at: Number(i.value) / Number(i.max || 1000) }; })()`);
const from = box.x + box.w * box.at, to = Math.min(box.x + box.w - 4, from + box.w * 0.15);
await app.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: from, y: box.y });
await app.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: from, y: box.y, button: 'left', clickCount: 1 });
for (let k = 1; k <= 8; k++) {
    await app.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: from + (to - from) * k / 8, y: box.y, button: 'left', buttons: 1 });
    await sleep(30);
}
const moved = Date.now();
const riseDuring = await waitFor(`(${rise}) !== ${riseBefore} && (${rise})`, 3000);
const followMs = Date.now() - moved;
await app.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: to, y: box.y, button: 'left', clickCount: 1 });
check(riseDuring && riseDuring < riseBefore, `dragging Kp up moves the step while dragging: rise ${riseBefore.toFixed(2)} → ${Number(riseDuring).toFixed(2)} ms (${followMs} ms)`);
check(followMs < 1000, `  it follows within a second (${followMs} ms)`);
await shot('v1-sheet-after-drag.png');
check(fs.readFileSync(control, 'utf8') === cppBefore, 'trying a gain does not write control.cpp');

// --- 2. a capture on the fake Twist -----------------------------------------------------------------------
await app.clickOn('[id="shell-tab-ownstudio.left.lab"]');
await sleep(4500);
await app.evaluate(`document.querySelector('[data-run-target="board"]')?.scrollIntoView({ block: 'center' }); true`);
await sleep(300);
if (!check(await waitFor(`document.querySelector('[data-run-target="board"]')?.disabled === false`, 20000), 'the fake Twist is ready')) {
    console.log(await app.evaluate(`[...document.querySelectorAll('.ownstudio-lab-checklist, [data-run-target], .ownstudio-workbench-body')].map(e => e.innerText).join('\\n---\\n').slice(0, 1500)`));
    await shot('v1-lab-not-ready.png');
}
await app.clickOn('[data-run-target="board"]');
await sleep(500);
check(await app.evaluate(`(() => { const b = [...document.querySelectorAll('button')].find(e => e.textContent.trim() === 'Switch on and run'); b?.click(); return !!b; })()`),
    'the power dialog (fake board) is confirmed');
check(await waitFor(`!!document.querySelector('.ownstudio-uplot canvas')`, 30000), 'the capture result opens');
const series = await waitFor(`(() => { const s = [...document.querySelectorAll('.ownstudio-plot-controls button')].map(b => b.textContent.trim());
    return s.includes('Predicted V_LOW1_V') && s; })()`, 20000);
check(!!series, `the result has the predicted series: ${JSON.stringify(series)}`);
const note = await app.evaluate(`document.querySelector('[data-predicted-note]')?.textContent ?? ''`);
check(/this run's conditions/.test(note) && /Kp 0\.000215/.test(note) && !/today/.test(note), `the note names the run's gains: ${note.trim()}`);
const record = (() => {
    const base = path.join(setup, 'ownstudio/records');
    const latest = fs.readdirSync(base).sort().pop();
    return JSON.parse(fs.readFileSync(path.join(base, latest, 'capture-board/record.json'), 'utf8'));
})();
check(record.conditions.kp === 0.000215 && typeof record.conditions.ti_s === 'number', `the record files the gains: ${JSON.stringify(record.conditions)}`);
// The predicted curve is on the canvas: uPlot draws it in its own colour (violet), so count those pixels.
await app.evaluate(`document.querySelector('.ownstudio-capture-result')?.scrollIntoView({ block: 'center' }); true`);
await sleep(500);
const violet = await app.evaluate(`(() => { const c = document.querySelector('.ownstudio-uplot canvas'); if (!c) return 0; const g = c.getContext('2d');
    const d = g.getImageData(0, 0, c.width, c.height).data; let n = 0;
    for (let i = 0; i < d.length; i += 4) { if (Math.abs(d[i] - 0xb4) < 24 && Math.abs(d[i + 1] - 0x9c) < 24 && Math.abs(d[i + 2] - 0xf0) < 24) n++; }
    return n; })()`);
check(violet > 200, `the dashed violet curve is on the plot (${violet} pixels)`);
await shot('v1-lab-capture.png');

// --- 3. its simulation at the same conditions ------------------------------------------------------------
if (await waitFor(`!!document.querySelector('[data-simulate-record]')`, 5000)) {
    await app.evaluate(`document.querySelector('[data-simulate-record]')?.scrollIntoView({ block: 'center' }); true`);
    await sleep(300);
    await app.clickOn('[data-simulate-record]');
    const twin = await waitFor(`(() => { const l = document.querySelector('polyline[data-predicted]'); return l && l.getAttribute('points').split(' ').length; })()`, 400000);
    check(twin > 100, `the board-and-simulation plot has the predicted line (${twin} points)`);
    await app.evaluate(`document.querySelector('polyline[data-predicted]')?.scrollIntoView({ block: 'center' }); true`);
    await shot('v1-lab-twin.png');
} else {
    check(false, 'Simulate at these conditions is offered');
}
check(!exceptions.length, `no browser exception${exceptions.length ? `: ${exceptions.join(' | ')}` : ''}`);
console.log(failures ? `${failures} failed` : 'all passed');
app.close();
process.exit(failures ? 1 : 0);
