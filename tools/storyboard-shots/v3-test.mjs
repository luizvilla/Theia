// SPDX-License-Identifier: LGPL-2.1-only
// V3 (#71, frames 20, 23): the board's own L and C, what-if values, sensor gains shown.
//   OWNSTUDIO_STORYBOARD_BOARD=1 OWNSTUDIO_STORYBOARD_HIGH=29.9 OWNSTUDIO_PYTHON=<a Python with pulsim> tools/storyboard-shots/run.sh <port> <setup> v3-test.mjs <setup> [shots dir]
// 1. Design › Output filter: L typed as 83.1 µH is a what-if. The sheet says so above it, the Twist on the canvas
//    shows it violet ("83.1 µH ≠ 33 µH"), and the Inspector names the board's value.
// 2. Lab: a capture on the fake Twist files the what-if in its conditions. The result says first that its
//    prediction (and, after "Simulate at these conditions", its simulation) were made with a what-if.
//    Conditions read with units and without the what-if sentence.
// 3. One click, "Back to the board's value", puts 33 µH back: setup.yaml, the canvas (no violet) and a design dot.
// 4. Inside the Twist: the power block shows board.yaml's output filter, and its Design button opens the Output
//    filter sheet. The measurement block draws each sensor's tile, its gain and offset on hover (W18), and says where they come from.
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
const consoleErrors = [];
app.on('Runtime.consoleAPICalled', e => e.type === 'error' && consoleErrors.push(e.args.map(a => a.value ?? a.description ?? '').join(' ').slice(0, 400)));
await waitForWindow(app);
await sleep(4000);
await app.send('Page.bringToFront');
let failures = 0;
const check = (ok, line) => { if (!ok) { failures++; } console.log(`${ok ? 'ok  ' : 'FAIL'} ${line}`); return ok; };
const waitFor = async (expression, timeout = 15000) => {
    for (const end = Date.now() + timeout; Date.now() < end; await sleep(100)) {
        const value = await app.evaluate(expression).catch(() => undefined);
        if (value) { return value; }
    }
    return undefined;
};
const shot = async name => { await sleep(400); fs.writeFileSync(path.join(shots, name), await app.screenshot()); };
const git = (...args) => execFileSync('git', ['-C', setup, ...args], { encoding: 'utf8' }).trim();
const key = async (k, code, vk) => {
    await app.send('Input.dispatchKeyEvent', { type: 'keyDown', key: k, code, windowsVirtualKeyCode: vk });
    await app.send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code, windowsVirtualKeyCode: vk });
};
const setupL = () => Number(/inductance_H: ([0-9.e-]+)/.exec(fs.readFileSync(path.join(setup, 'ownstudio/setup.yaml'), 'utf8'))?.[1] ?? NaN);
const untilL = async (want, timeout = 15000) => {
    for (const end = Date.now() + timeout; Date.now() < end; await sleep(200)) {
        if (Math.abs(setupL() - want) < want * 1e-3) { return true; }
    }
    return false;
};
const boardRow = `document.querySelector('.react-flow__node[data-id="board"] [data-value="inductance_H"]')`;
const violet = sel => `(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return null;
    const c = getComputedStyle(e).color.match(/\\d+/g).map(Number); return Math.abs(c[0] - 0xb4) < 20 && Math.abs(c[1] - 0x9c) < 20 && Math.abs(c[2] - 0xf0) < 20; })()`;

// The board's sheets as a setup made today has them.
for (const sheet of ['output_filter.py', 'control_loop.py', 'operating_point.py']) {
    fs.copyFileSync(path.join(root, 'boards/twist/design', sheet), path.join(setup, 'ownstudio/design', sheet));
}
git('add', '-A', 'ownstudio/design');
git('-c', 'user.name=test', '-c', 'user.email=test@example.invalid', 'commit', '-qm', 'test: the board\'s V3 sheets', '--allow-empty');

// --- 1. a what-if L ----------------------------------------------------------------------------------------
await app.clickOn('[id="shell-tab-ownstudio.left.design"]');
await waitFor(`!!document.querySelector('.ownstudio-sheet-item[data-sheet="output_filter"]')`);
await app.clickOn('.ownstudio-sheet-item[data-sheet="output_filter"]');
if (!check(await waitFor(`!!document.querySelector('[data-field="L"] input.ownstudio-number')`, 30000), 'the Output filter sheet shows L')) {
    await shot('v3-no-sheet.png');
    console.log(await app.evaluate(`document.querySelector('.ownstudio-workbench-body')?.innerText.slice(0, 600) ?? 'no workbench body'`));
    console.log('exceptions:', exceptions.join('\n'), '\nconsole errors:', consoleErrors.join('\n'));
}
const typeL = async text => {
    await app.evaluate(`(() => { const i = document.querySelector('[data-field="L"] input.ownstudio-number'); i.scrollIntoView({ block: 'center' }); i.focus(); i.select(); })()`);
    await app.send('Input.insertText', { text });
    await key('Enter', 'Enter', 13);
};
// Luiz's trial left L at 83.1 µH: a setup like that opens with the what-if already marked.
if (Math.abs(setupL() - 33e-6) > 1e-9) {
    const opened = await waitFor(`document.querySelector('[data-what-if-banner]')?.textContent`);
    check(/What-if: L/.test(opened ?? ''), `a setup saved with another L opens with it marked: "${opened}"`);
    await typeL('33u');
    check(await untilL(33e-6), `typing 33 µH puts the board's value (setup.yaml L = ${setupL()})`);
}
check(await waitFor(`!document.querySelector('[data-what-if-banner]')`), 'at the board\'s own L, the sheet names no what-if');
await app.clickOn('[id="shell-tab-ownstudio.canvas"]');
await sleep(800);
check(await waitFor(`!document.querySelector('[data-what-if]')`), '  and nothing on the canvas is marked');
await app.clickOn('.ownstudio-sheet-item[data-sheet="output_filter"]');
await waitFor(`!!document.querySelector('[data-field="L"] input.ownstudio-number')`);
await typeL('83.1u');
check(await untilL(83.1e-6), `typing 83.1 µH writes it on the Twist (setup.yaml L = ${setupL()})`);
const banner = await waitFor(`document.querySelector('[data-what-if-banner]')?.textContent`);
check(/What-if: L 83\.1 µH/.test(banner ?? '') && /33 µH/.test(banner ?? ''), `the sheet says it is a what-if: "${banner}"`);
const ref = await app.evaluate(`document.querySelector('[data-board-l]')?.textContent ?? ''`);
check(ref === 'Twist 33 µH', `the ripple chart's reference line stays the Twist's own L: "${ref}"`);
await shot('v3-sheet-what-if.png');
await app.clickOn('[id="shell-tab-ownstudio.canvas"]');
await sleep(800);
const node = await waitFor(`${boardRow}?.dataset.whatIf === 'yes' && ${boardRow}.textContent`);
check(/83\.1 µH ≠ 33 µH/.test(node ?? ''), `the Twist on the canvas marks it: "${node}"`);
check(await app.evaluate(violet('.react-flow__node[data-id="board"] [data-value="inductance_H"] b')), '  in violet');
check(await app.evaluate(`!document.querySelector('.react-flow__node[data-id="board"] [data-value="capacitance_F"]')?.dataset.whatIf`), '  C, the board\'s own, is not marked');
await app.clickOn('.react-flow__node[data-id="board"] .ownstudio-node-head');
const field = await waitFor(`(() => { const f = document.querySelector('#ownstudio\\\\.inspector [data-what-if="yes"]'); return f && f.parentElement.textContent; })()`);
check(/what-if/.test(field ?? '') && /has 33 µH/.test(field ?? ''), `the Inspector names the board's value: "${(field ?? '').slice(0, 160)}"`);
check(await app.evaluate(`!!document.querySelector('#ownstudio\\\\.inspector [data-action^="Back to the board"]')`), '  and offers to go back to it');
await shot('v3-canvas-what-if.png');

// --- 2. a capture with the what-if --------------------------------------------------------------------------
await app.clickOn('[id="shell-tab-ownstudio.left.lab"]');
await sleep(4500);
await app.evaluate(`document.querySelector('[data-run-target="board"]')?.scrollIntoView({ block: 'center' }); true`);
await sleep(300);
if (!check(await waitFor(`document.querySelector('[data-run-target="board"]')?.disabled === false`, 20000), 'the fake Twist is ready')) {
    await shot('v3-lab-not-ready.png');
}
await app.clickOn('[data-run-target="board"]');
await sleep(500);
check(await app.evaluate(`(() => { const b = [...document.querySelectorAll('button')].find(e => e.textContent.trim() === 'Switch on and run'); b?.click(); return !!b; })()`),
    'the power dialog (fake board) is confirmed');
check(await waitFor(`!!document.querySelector('.ownstudio-uplot canvas')`, 30000), 'the capture result opens');
const record = (() => {
    const base = path.join(setup, 'ownstudio/records');
    return JSON.parse(fs.readFileSync(path.join(base, fs.readdirSync(base).sort().pop(), 'capture-board/record.json'), 'utf8'));
})();
check(Math.abs(record.conditions.inductance_H - 83.1e-6) < 1e-12 && /L 83\.1 µH \(the board has 33 µH\)/.test(record.conditions.what_if ?? ''),
    `the record files the what-if: ${JSON.stringify(record.conditions)}`);
// What the card says first, in order: title, then the notice, then the conditions.
const card = `[...document.querySelectorAll('.ownstudio-card')].find(c => c.querySelector('[data-conditions]'))`;
const order = await waitFor(`(() => { const c = ${card}; const n = c?.querySelector('[data-what-if-notice]'); if (!n) return null;
    const kids = [...c.children]; return { notice: n.textContent.trim(), at: kids.indexOf(n), conditions: kids.indexOf(c.querySelector('[data-conditions]')),
    text: c.querySelector('[data-conditions]').textContent }; })()`, 20000);
check(order && order.at === 1 && order.conditions > order.at, `the result says it first (child ${order?.at}, conditions at ${order?.conditions})`);
check(/^Predicted with a what-if: L 83\.1 µH \(the board has 33 µH\)\. The measurement is the board's own\.$/.test(order?.notice ?? ''), `  "${order?.notice}"`);
check(/L 83\.1 µH/.test(order?.text ?? '') && /C 14\.1 µF/.test(order?.text ?? '') && / Ω/.test(order?.text ?? '') && !/board has|what_if/.test(order?.text ?? ''),
    `conditions read with units, without the sentence: "${order?.text}"`);
await app.evaluate(`${card}?.scrollIntoView({ block: 'start' }); true`);
await shot('v3-lab-notice.png');
if (await waitFor(`!!document.querySelector('[data-simulate-record]')`, 5000)) {
    await app.evaluate(`document.querySelector('[data-simulate-record]')?.scrollIntoView({ block: 'center' }); true`);
    await sleep(300);
    await app.clickOn('[data-simulate-record]');
    const twin = await waitFor(`(() => { const n = document.querySelector('[data-what-if-notice]')?.textContent ?? ''; return /^\\s*Simulated and predicted/.test(n) && n.trim(); })()`, 400000);
    if (!check(/Simulated and predicted with a what-if: L 83\.1 µH/.test(twin ?? ''), `its simulation says so too: "${twin}"`)) {
        await shot('v3-no-twin.png');
        console.log(await app.evaluate(`document.querySelector('.ownstudio-workbench-body, #ownstudio\\\\.workbench\\\\.lab')?.innerText.slice(0, 1500) ?? ''`));
    }
    const base = path.join(setup, 'ownstudio/records');
    const simFile = path.join(base, fs.readdirSync(base).sort().pop(), 'capture-simulator/record.json');
    const sim = fs.existsSync(simFile) ? JSON.parse(fs.readFileSync(simFile, 'utf8')) : { conditions: {} };
    check(Math.abs(sim.conditions.inductance_H - 83.1e-6) < 1e-12 && /L 83\.1 µH/.test(sim.conditions.what_if ?? ''), `the simulation ran at the what-if: ${JSON.stringify(sim.conditions)}`);
    await app.evaluate(`${card}?.scrollIntoView({ block: 'start' }); true`);
    await shot('v3-lab-twin-notice.png');
} else {
    check(false, 'Simulate at these conditions is offered');
}

// --- 3. back to the board's value -----------------------------------------------------------------------------
const dots = () => git('log', '--format=%s', '-20').split('\n').filter(s => s.startsWith('design:'));
const dotsBefore = dots().length;
await app.clickOn('[id="shell-tab-ownstudio.left.design"]');
await sleep(1000);
await app.clickOn('[id="shell-tab-ownstudio.canvas"]');
await sleep(800);
// Frame 20: inside the Twist, the Power block shows the what-if too, with the way back and its sheet.
await app.doubleClickOn('.react-flow__node[data-id="board"]');
await waitFor(`!!document.querySelector('.ownstudio-inside-view')`);
await app.clickOn('.ownstudio-inside-block[data-block="power"]');
const powerIf = await waitFor(`(() => { const f = document.querySelector('#ownstudio\\\\.inspector [data-what-if="yes"]'); return f && f.parentElement.textContent; })()`);
check(/L per leg83\.1 µH/.test(powerIf ?? '') && /has 33 µH/.test(powerIf ?? ''), `the Power block marks the what-if: "${(powerIf ?? '').slice(0, 120)}"`);
const powerActions = await app.evaluate(`[...document.querySelectorAll('#ownstudio\\\\.inspector [data-action]')].map(b => b.dataset.action)`);
check(powerActions.includes("Back to the board's value") && powerActions.includes('Design: Output filter'), `  with ${JSON.stringify(powerActions)}`);
await shot('v3-inside-power-what-if.png');
await app.clickOn('.ownstudio-inside-breadcrumb button');
await waitFor(`!document.querySelector('.ownstudio-inside-view')`);
await app.clickOn('.react-flow__node[data-id="board"] .ownstudio-node-head');
await waitFor(`!!document.querySelector('#ownstudio\\\\.inspector [data-action^="Back to the board"]')`);
await app.clickOn('#ownstudio\\.inspector [data-action^="Back to the board"]');
check(await untilL(33e-6), `one click puts the board's L back (setup.yaml L = ${setupL()})`);
check(await waitFor(`!document.querySelector('[data-what-if]') && !document.querySelector('[data-what-if-banner]')`), '  nothing is marked any more');
const back = await waitFor(`${boardRow}?.textContent`);
check(/^.*33 µH$/.test(back ?? '') && !/≠/.test(back ?? ''), `  the Twist shows "${back}"`);
for (const end = Date.now() + 15000; Date.now() < end && dots().length <= dotsBefore; await sleep(300)) { /* wait for the dot */ }
check(/back to the board's 33 µH/.test(dots()[0] ?? ''), `  the timeline says so: "${dots()[0]}"`);
await shot('v3-back.png');

// --- 4. inside the Twist ---------------------------------------------------------------------------------------
await app.doubleClickOn('.react-flow__node[data-id="board"]');
check(await waitFor(`!!document.querySelector('.ownstudio-inside-view')`), 'double-clicking the Twist opens its inside');
await app.clickOn('.ownstudio-inside-block[data-block="measurement"]');
// W18 (#122): a tile per sensor, its gain and offset in the cases' hovers, where they come from in the heading's.
const sensors = await waitFor(`(() => { const t = [...document.querySelectorAll('#ownstudio\\\\.inspector [data-sensor] [data-case]')];
    return t.length && JSON.stringify({ hovers: t.map(c => c.dataset.hover), head: document.querySelector('#ownstudio\\\\.inspector [data-sensors-head]')?.dataset.hover }); })()`);
const read = JSON.parse(sensors || '{"hovers":[]}');
const gains = read.hovers.filter(h => /^gain [-−]?[0-9.e-]+/.test(h));
check(gains.length >= 6, `the measurement block draws each sensor's tile, its gain on hover (${gains.length}: ${gains.slice(0, 2).join(' | ')})`);
// W9: the board's calibration once linked, else the devicetree's with the reason.
check(/the board's, read after its last upload or link|the devicetree's defaults: /.test(read.head || ''), '  and says where they come from');
await shot('v3-inside-measurement.png');
await app.clickOn('.ownstudio-inside-block[data-block="power"]');
const power = await waitFor(`(() => { const t = document.querySelector('#ownstudio\\\\.inspector')?.textContent ?? ''; return /Output filter/.test(t) && t; })()`);
check(/L 33 µH · C 14\.1 µF \(board\.yaml\)/.test(power || ''), 'the power block shows the output filter from board.yaml');
check(!/what-if/.test(power || ''), '  and, back at the board\'s values, no what-if');
await shot('v3-inside-power.png');
// Start from another sheet, so the button has to choose the Output filter.
await app.evaluate(`document.querySelector('.ownstudio-sheet-item[data-sheet="control_loop"]')?.click(); true`);
await app.clickOn('#ownstudio\\.inspector [data-action="Design: Output filter"]');
check(await waitFor(`!!document.querySelector('.ownstudio-sheet-item.ownstudio-selected[data-sheet="output_filter"]') && !!document.querySelector('[data-sheet="output_filter"] [data-field="L"]')`),
    'its Design button opens the Output filter sheet');
await shot('v3-power-design.png');

check(!exceptions.length, `no browser exception${exceptions.length ? `: ${exceptions.join(' | ')}` : ''}`);
console.log(failures ? `${failures} failed` : 'all passed');
app.close();
process.exit(failures ? 1 : 0);
