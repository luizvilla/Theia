// SPDX-License-Identifier: LGPL-2.1-only
// V5 (#73, frame 19): the canvas shows what setup_routine() in main.cpp sets, each setting with its origin.
//   OWNSTUDIO_PYTHON=<venv python> tools/storyboard-shots/run.sh <port> <setup> v5-test.mjs <setup> [shots dir]
// 1. Inside the Twist, in Code: the Controller shows the control period with its line, what it runs, and the
//    frequency as the board's default; the Driver shows both legs in buck, with their lines; the Power block shows
//    the capacitors main.cpp connects.
// 2. A change on disk (as an agent or a restore makes it) is followed without a click: a calculated period is
//    "set by your code", with the line and what it computes (frame 19); a dead time set in the code shows its line.
// 3. The line is a link: it opens main.cpp in Code with the cursor on that line.
// 4. Typed in the editor, a setting follows on save, not before.
// 5. Unfinished code does not mislead the reading; a main.cpp without setup_routine() is a "custom setup";
//    putting the file back (git checkout, as a restore does) brings the settings back.
// 6. The Inspector keeps the reading across workbench switches.
// Never switches power on: no board is needed.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { connect, waitForWindow, sleep } from './cdp.mjs';

const [port, setup, shots = '/data/ownstudio/build/slice2/shots'] = process.argv.slice(2);
fs.mkdirSync(shots, { recursive: true });
const app = await connect(port);
const exceptions = [];
await app.send('Runtime.enable');
app.on('Runtime.exceptionThrown', e => exceptions.push(e.exceptionDetails?.exception?.description ?? e.exceptionDetails?.text));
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
const key = async (k, code, vk, modifiers = 0) => {
    await app.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: k, code, windowsVirtualKeyCode: vk, modifiers });
    await app.send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code, windowsVirtualKeyCode: vk, modifiers });
};
const MAIN = path.join(setup, 'src/main.cpp');
const original = fs.readFileSync(MAIN, 'utf8');
const lineOf = (text, needle) => text.split('\n').findIndex(l => l.includes(needle)) + 1;

/** The Inspector's setting rows: label → { value, origin, line, note }. */
const settings = () => app.evaluate(`(() => {
    const out = {};
    for (const row of document.querySelectorAll('#ownstudio\\\\.inspector .ownstudio-setting')) {
        const label = row.dataset.fieldLabel;
        const note = document.querySelector('#ownstudio\\\\.inspector [data-setting-note="' + label + '"]');
        // V6: a setting the canvas may change is a field or a list, its value the field's.
        const input = row.querySelector('input, select');
        out[label] = { value: input ? input.value : row.querySelector('b')?.childNodes[0]?.textContent ?? '', origin: row.dataset.origin, line: row.dataset.line,
            text: row.textContent, note: note?.textContent ?? '' };
    }
    return JSON.stringify(out);
})()`).then(JSON.parse);
const until = async (test, timeout = 15000) => {
    let last = {};
    for (const end = Date.now() + timeout; Date.now() < end; await sleep(200)) {
        last = await settings();
        if (test(last)) { return last; }
    }
    return last;
};
const inspectorTitle = () => app.evaluate(`document.querySelector('#ownstudio\\\\.inspector .ownstudio-panel-head')?.textContent ?? ''`);

// --- 1. inside the Twist, in Code ------------------------------------------------------------------------------
await app.clickOn('[id="shell-tab-ownstudio.left.code"]');
await waitFor(`!!document.querySelector('.react-flow__node[data-id="board"]')`, 30000);
await app.doubleClickOn('.react-flow__node[data-id="board"]');
check(await waitFor(`!!document.querySelector('.ownstudio-inside-view')`), 'double-clicking the Twist opens its inside');
await app.clickOn('.ownstudio-inside-block[data-block="controller"]');
const periodLine = lineOf(original, 'task.createCritical');
let s = await until(x => x['Control period']);
check(s['Control period']?.value === '100 µs' && s['Control period']?.origin === 'code' && s['Control period']?.line === String(periodLine),
    `Controller: control period 100 µs from main.cpp:${periodLine} (${JSON.stringify(s['Control period'])})`);
check(/main\.cpp:\d+/.test(s['Control period']?.text ?? '') && s['Control period'].text.includes(`main.cpp:${periodLine}`), '  the line is shown');
check(s.Runs?.value === 'loop_critical_task()', `  runs loop_critical_task() (${s.Runs?.value})`);
check(s.Frequency?.value === '200 kHz' && s.Frequency?.origin === 'default' && /default/.test(s.Frequency?.text ?? ''),
    `  frequency 200 kHz, the board's default (${s.Frequency?.text})`);
check(s.Sensors?.origin === 'code' && s.Sensors?.line === String(lineOf(original, 'enableDefaultTwistSensors')), '  the sensors enabled, with their line');
await shot('v5-controller.png');

await app.clickOn('.ownstudio-inside-block[data-block="driver"]');
s = await until(x => x.Legs);
const buckLine = String(lineOf(original, 'initBuck(ALL)'));
// V6 (frame 18): one row for both legs while they agree.
check(s.Legs?.value === 'buck' && s.Legs?.line === buckLine, `Driver: LEG1 and LEG2 in buck, main.cpp:${buckLine} (${JSON.stringify(s.Legs)})`);
check(s['Dead time']?.origin === 'default' && /^\d+ ns$/.test(s['Dead time']?.value ?? ''),
    `  dead time the board's default (${s['Dead time']?.value})`);
check(s['Phase shift LEG2']?.value === '0°' && s['Phase shift LEG2']?.origin === 'default', '  phase shift LEG2 0°, default');
const driverText = await app.evaluate(`document.querySelector('#ownstudio\\\\.inspector')?.textContent ?? ''`);
check(!/main\.cpp:42/.test(driverText) && !/Set in/.test(driverText), '  the old fixed "Set in setup() · main.cpp:42" is gone');
await shot('v5-driver.png');

await app.clickOn('.ownstudio-inside-block[data-block="power"]');
s = await until(x => x['Capacitor']);
check(s['Capacitor']?.value === 'connected' && s['Capacitor']?.line === String(lineOf(original, 'connectCapacitor(ALL)')),
    `Power: the capacitors connected by main.cpp:${lineOf(original, 'connectCapacitor(ALL)')}`);

// --- 2. a change on disk, as an agent makes it ---------------------------------------------------------------------
await app.clickOn('.ownstudio-inside-block[data-block="controller"]');
await until(x => x['Control period']);
const agent = original
    .replace('static uint32_t control_task_period = 100;', 'static uint32_t control_task_period = 100;\nstatic uint32_t f_ctrl = 10000;')
    .replace('task.createCritical(loop_critical_task, 100);', 'task.createCritical(loop_critical_task, 1000000 / f_ctrl);')
    .replace('shield.power.connectCapacitor(ALL);', 'shield.power.connectCapacitor(ALL);\n    shield.power.setDeadTime(ALL, 200, 200);');
fs.writeFileSync(MAIN, agent);
const computedLine = lineOf(agent, 'task.createCritical');
s = await until(x => x['Control period']?.origin === 'computed');
check(s['Control period']?.value === 'set by your code', `frame 19: a calculated period is "set by your code" (${s['Control period']?.value})`);
check(s['Control period']?.note === `main.cpp:${computedLine} computes it: 1000000 / f_ctrl. Edit it there.`, `  "${s['Control period']?.note}"`);
check(await inspectorTitle() === 'Controller', '  followed without a click: the Controller is still shown');
const purple = await app.evaluate(`(() => { const b = document.querySelector('#ownstudio\\\\.inspector [data-origin="computed"] b'); if (!b) return false;
    const c = getComputedStyle(b).color.match(/\\d+/g).map(Number); return Math.abs(c[0] - 0xb4) < 20 && Math.abs(c[1] - 0x9c) < 20 && Math.abs(c[2] - 0xf0) < 20; })()`);
check(purple, '  shown violet, as frame 19 has it');
await shot('v5-set-by-your-code.png');
await app.clickOn('.ownstudio-inside-block[data-block="driver"]');
const deadLine = lineOf(agent, 'setDeadTime');
s = await until(x => x['Dead time']?.origin === 'code');
check(s['Dead time']?.value === '200 ns' && s['Dead time']?.line === String(deadLine),
    `the dead time the code sets: 200 ns, main.cpp:${deadLine}`);

// --- 3. the line opens main.cpp in Code ----------------------------------------------------------------------------
await app.clickOn(`#ownstudio\\.inspector [data-field-label="Dead time"] .ownstudio-code-link`);
const active = await waitFor(`(() => { const t = document.querySelector('#theia-main-content-panel .p-TabBar-tab.p-mod-current .p-TabBar-tabLabel, #theia-main-content-panel .lm-TabBar-tab.lm-mod-current .lm-TabBar-tabLabel');
    const n = document.querySelector('#theia-main-content-panel .monaco-editor .active-line-number');
    return t && n && t.textContent === 'main.cpp' && n.textContent.trim() === '${deadLine}' && t.textContent + ':' + n.textContent.trim(); })()`);
check(!!active, `the link opens main.cpp with the cursor on line ${deadLine} (${active})`);
await shot('v5-link.png');

// --- 4. typed in the editor: followed on save ------------------------------------------------------------------------
// The cursor is at the start of the dead time's line: select the line and type another.
await key('End', 'End', 35, 8);     // Shift+End
await app.send('Input.insertText', { text: '    shield.power.setDeadTime(ALL, 150, 150);' });
await sleep(1500);
s = await settings();
const unsaved = fs.readFileSync(MAIN, 'utf8');
check(unsaved.includes('setDeadTime(ALL, 200, 200)'), '  typed, not saved yet: the file still has 200 ns');
check(s['Dead time']?.value === '200 ns', `  and the Inspector too, before the save (${s['Dead time']?.value})`);
await key('s', 'KeyS', 83, 2);      // Ctrl+S
s = await until(x => x['Dead time']?.value === '150 ns');
check(fs.readFileSync(MAIN, 'utf8').includes('setDeadTime(ALL, 150, 150);'), '  Ctrl+S saves it');
check(s['Dead time']?.value === '150 ns' && s['Dead time']?.line === String(deadLine), `  and the Inspector follows on save (${s['Dead time']?.value})`);
await shot('v5-saved.png');

// --- 5. unfinished code; a custom setup; put back -------------------------------------------------------------------
const unfinished = fs.readFileSync(MAIN, 'utf8').replace('shield.power.setDeadTime(ALL, 150, 150);', 'shield.power.setDeadTime(ALL, 150, 150);\n    shield.power.setPhaseShift(LEG2, ');
fs.writeFileSync(MAIN, unfinished);
s = await until(x => x['Phase shift LEG2'] && x.Legs, 4000);
await sleep(1500);
s = await settings();
check(s['Dead time']?.value === '150 ns' && s.Legs?.value === 'buck' && s['Phase shift LEG2']?.origin === 'default',
    `unfinished code (a call left open) does not mislead the rest (${s['Dead time']?.value}, ${s.Legs?.value}, phase ${s['Phase shift LEG2']?.value})`);
fs.writeFileSync(MAIN, original.replaceAll('setup_routine()', 'my_setup()'));
s = await until(x => x.Settings);
check(s.Settings?.value === 'custom setup' && /no setup_routine\(\)/.test(s.Settings?.note ?? ''), `no setup_routine(): "custom setup" (${s.Settings?.note})`);
check(!s['Dead time'] && !s.Legs, '  and no setting is shown as if read');
await shot('v5-custom-setup.png');
git('checkout', '--', 'src/main.cpp');
s = await until(x => x.Legs?.value === 'buck');
check(s.Legs?.value === 'buck' && s['Dead time']?.origin === 'default', 'the file put back (git checkout): the settings come back');

// --- 6. across workbenches ------------------------------------------------------------------------------------------
await app.clickOn('.ownstudio-inside-block[data-block="controller"]');
for (const bench of ['design', 'lab', 'code']) {
    await app.clickOn(`[id="shell-tab-ownstudio.left.${bench}"]`);
    await sleep(600);
    s = await settings();
    check(s['Control period']?.value === '100 µs', `${bench}: the Controller still shows the control period (${s['Control period']?.value})`);
}

check(!exceptions.length, `no browser exception${exceptions.length ? `: ${exceptions.join(' | ')}` : ''}`);
fs.writeFileSync(MAIN, original);
console.log(failures ? `${failures} failed` : 'all passed');
app.close();
process.exit(failures ? 1 : 0);
