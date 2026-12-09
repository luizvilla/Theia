// SPDX-License-Identifier: LGPL-2.1-only
// V6 (#74, frame 18): a board setting changed in the Inspector is written into setup_routine().
//   OWNSTUDIO_PYTHON=<venv python> tools/storyboard-shots/run.sh <port> <setup> v6-test.mjs <setup> [shots dir]
// Real mouse and keyboard, on a copy of the trial setup whose period is written once (as the buck example now has it).
// 1. Frame 18: the dead time, not in the code, typed as 200: one line is added after initBuck, green for a moment,
//    saved (main.cpp had no unsaved edits); the Inspector shows its line and "Use the board's default (100 ns)".
// 2. Typed back to 100: the line stays, with 100. Ctrl+Z (focus in the Inspector) takes back each edit, Ctrl+Y redoes;
//    "Use the board's default" removes the line: main.cpp is as it was.
// 3. Main.cpp with unsaved edits (W11, Q314): the setting is refused, "Save main.cpp first"; after Ctrl+S it is written.
// 4. Each setting, one at a time, changes only its own line: legs' mode (a list), frequency, phase shift, period
//    (written once, in its declaration), capacitor (a list). In Lab too.
// 5. Refused, the file untouched: a frequency below the board's, text that is not a value, a main.cpp that does not read (W11).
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
const shot = async name => { await sleep(300); fs.writeFileSync(path.join(shots, name), await app.screenshot()); };
const git = (...args) => execFileSync('git', ['-C', setup, ...args], { encoding: 'utf8' }).trim();
const q = s => JSON.stringify(s);
const INSPECTOR = '#ownstudio\\.inspector';
const box = sel => app.evaluate(`(() => { const e = document.querySelector(${q(sel)}); if (!e) return null; e.scrollIntoView({ block: 'nearest' });
    const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
const pointer = (type, at, button = 'left', buttons = 0) => app.send('Input.dispatchMouseEvent', { type, x: at.x, y: at.y, button, buttons, clickCount: type === 'mouseMoved' ? 0 : 1 });
const click = async at => { if (!at) { return false; } await pointer('mouseMoved', at, 'none'); await sleep(100); await pointer('mousePressed', at, 'left', 1); await pointer('mouseReleased', at); await sleep(350); return true; };
const KEYS = { Enter: 13, Escape: 27, ArrowDown: 40, ArrowUp: 38, End: 35, Home: 36, z: 90, y: 89, a: 65, s: 83 };
const key = async (k, modifiers = 0) => {
    for (const type of ['rawKeyDown', 'keyUp']) {
        await app.send('Input.dispatchKeyEvent', { type, key: k, code: k.length === 1 ? `Key${k.toUpperCase()}` : k, windowsVirtualKeyCode: KEYS[k], modifiers });
    }
    if (k === 'Enter') { await app.send('Input.dispatchKeyEvent', { type: 'char', key: 'Enter', text: '\r' }); }
    await sleep(350);
};
const MAIN = path.join(setup, 'src/main.cpp');
const read = () => fs.readFileSync(MAIN, 'utf8');
/** The lines that differ between two texts: [before, after] for each changed line, plus counts of added and removed lines. */
const diff = (a, b) => {
    const x = a.split('\n'), y = b.split('\n');
    let top = 0; while (top < x.length && top < y.length && x[top] === y[top]) { top++; }
    let bottom = 0; while (bottom < x.length - top && bottom < y.length - top && x[x.length - 1 - bottom] === y[y.length - 1 - bottom]) { bottom++; }
    return { before: x.slice(top, x.length - bottom), after: y.slice(top, y.length - bottom), at: top + 1 };
};
const untilFile = async (test, timeout = 10000) => {
    for (const end = Date.now() + timeout; Date.now() < end; await sleep(150)) { if (test(read())) { return true; } }
    return false;
};
const settings = () => app.evaluate(`(() => {
    const out = {};
    for (const row of document.querySelectorAll('${INSPECTOR.replace('\\', '\\\\')} .ownstudio-setting')) {
        const input = row.querySelector('input, select');
        out[row.dataset.fieldLabel] = { value: input ? input.value : row.querySelector('b')?.childNodes[0]?.textContent ?? '', origin: row.dataset.origin,
            line: row.dataset.line, text: row.textContent };
    }
    out._notes = [...document.querySelectorAll('${INSPECTOR.replace('\\', '\\\\')} .ownstudio-inspector-note, ${INSPECTOR.replace('\\', '\\\\')} .ownstudio-field')].map(n => n.textContent).join(' | ');
    return JSON.stringify(out);
})()`).then(JSON.parse);
const until = async (test, timeout = 10000) => {
    let last = {};
    for (const end = Date.now() + timeout; Date.now() < end; await sleep(150)) { last = await settings(); if (test(last)) { return last; } }
    return last;
};
const field = label => `${INSPECTOR} [data-field-label="${label}"] input`;
const typeIn = async (label, text) => {
    check(await click(await box(field(label))), `  the field "${label}" is there`);
    await key('a', 2);
    await app.send('Input.insertText', { text });
    await key('Enter');
};
/** A list (select) moved with the keyboard, as a user does once it has the focus. */
const choose = async (label, value) => {
    const sel = `${INSPECTOR} [data-field-label="${label}"] select`;
    const options = await app.evaluate(`[...document.querySelector(${q(sel)})?.options ?? []].map(o => o.value)`);
    const from = await app.evaluate(`document.querySelector(${q(sel)})?.value`);
    if (!check(options?.includes(value), `  the list "${label}" offers ${value} (${JSON.stringify(options)})`)) { return; }
    await app.evaluate(`document.querySelector(${q(sel)}).focus()`);
    const steps = options.indexOf(value) - options.indexOf(from);
    for (let i = 0; i < Math.abs(steps); i++) { await key(steps > 0 ? 'ArrowDown' : 'ArrowUp'); }
};
/** The visible editor's text area (the panel may hold hidden editors too). */
const editorBox = () => app.evaluate(`(() => { const e = [...document.querySelectorAll('#theia-main-content-panel .monaco-editor .view-lines')]
    .find(v => { const r = v.getBoundingClientRect(); return r.width > 50 && r.height > 50; });
    if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.x + Math.min(200, r.width / 2), y: r.y + 30 }; })()`);
/** Into main.cpp as a user goes there: the Inspector's main.cpp:N link opens it with the cursor on that line. */
const focusEditor = async () => {
    await click(await box(`${INSPECTOR} .ownstudio-setting .ownstudio-code-link`));
    await waitFor(`!!document.activeElement?.closest('#theia-main-content-panel .monaco-editor')`, 5000);
};
const focusInspector = () => click(box(`${INSPECTOR} .ownstudio-panel-head`)).then(() => undefined);
const block = id => app.clickOn(`.ownstudio-inside-block[data-block="${id}"]`);

// A setup made from today's buck example: the period written once, in its declaration.
const made = read().replace('task.createCritical(loop_critical_task, 100);', 'task.createCritical(loop_critical_task, control_task_period);');
fs.writeFileSync(MAIN, made);
git('-c', 'user.name=test', '-c', 'user.email=test@example.invalid', 'commit', '-qam', 'test: the period written once, as the buck example has it');
const original = read();

await app.clickOn('[id="shell-tab-explorer-view-container"]');
await waitFor(`!!document.querySelector('.react-flow__node[data-id="board"]')`, 30000);
await app.doubleClickOn('.react-flow__node[data-id="board"]');
check(await waitFor(`!!document.querySelector('.ownstudio-inside-view')`), 'double-clicking the Twist opens its inside');
// main.cpp open beside, to see the line written.
await block('controller');
await until(x => x['Control period']);
await app.clickOn(`${INSPECTOR} [data-field-label="Runs"] .ownstudio-code-link`);
await waitFor(`document.querySelector('#theia-main-content-panel .lm-TabBar-tab.lm-mod-current .lm-TabBar-tabLabel')?.textContent === 'main.cpp'`);
await block('driver');
let s = await until(x => x['Dead time']);
check(s['Dead time']?.value === '100 ns' && s['Dead time']?.origin === 'default', `Driver: the dead time is a field, the board's default 100 ns (${JSON.stringify(s['Dead time'])})`);
check(/LEG1 \+ LEG2, buck|buck/.test(s.Legs?.text ?? '') && s.Legs?.value === 'buck', `  Legs: LEG1 + LEG2, buck, chosen from a list (${s.Legs?.text})`);

// --- 1. frame 18: a dead time not in the code --------------------------------------------------------------------
await typeIn('Dead time', '200');
check(await untilFile(t => t.includes('setDeadTime(ALL, 200, 200);')), 'typed 200: written into main.cpp and saved');
let d = diff(original, read());
const initLine = original.split('\n').findIndex(l => l.includes('initBuck(ALL)')) + 1;
check(d.before.length === 0 && d.after.length === 1 && d.after[0] === '    shield.power.setDeadTime(ALL, 200, 200);' && d.at === initLine + 1,
    `  one line added, right after initBuck (line ${d.at}: "${d.after[0]}")`);
check(await waitFor(`!!document.querySelector('#theia-main-content-panel .ownstudio-line-written')`, 3000), '  the written line shows green in the editor');
await shot('v6-frame18.png');
s = await until(x => x['Dead time']?.origin === 'code');
check(s['Dead time']?.value === '200 ns' && s['Dead time']?.line === String(initLine + 1), `  the Inspector shows it from main.cpp:${initLine + 1}`);
check(await app.evaluate(`document.querySelector('${INSPECTOR.replace('\\', '\\\\')} [data-reset="Dead time"]')?.textContent`) === 'Use the board\'s default (100 ns)',
    '  with "Use the board\'s default (100 ns)" under it');
await sleep(3200);
check(!await app.evaluate(`!!document.querySelector('#theia-main-content-panel .ownstudio-line-written')`), '  green only for a few seconds');

// --- 2. typed back to the default; undo, redo; the board's default ------------------------------------------------
await typeIn('Dead time', '100');
check(await untilFile(t => t.includes('setDeadTime(ALL, 100, 100);')), 'typed 100 (the default): the line stays, with 100');
await focusInspector();
await key('z', 2);
check(await untilFile(t => t.includes('setDeadTime(ALL, 200, 200);')), 'Ctrl+Z in the Inspector: back to 200');
await key('z', 2);
check(await untilFile(t => t === original), '  Ctrl+Z again: the line is gone, main.cpp as it was');
s = await until(x => x['Dead time']?.origin === 'default');
check(s['Dead time']?.origin === 'default', '  and the Inspector says default again');
await key('y', 2);
check(await untilFile(t => t.includes('setDeadTime(ALL, 200, 200);')), '  Ctrl+Y: the line is back');
await until(x => x['Dead time']?.origin === 'code');
await click(await box(`${INSPECTOR} [data-reset="Dead time"]`));
check(await untilFile(t => t === original), '"Use the board\'s default" removes the line: main.cpp as it was');

// --- 3. main.cpp with unsaved edits --------------------------------------------------------------------------------
await focusEditor();
await key('End', 2);       // Ctrl+End: the end of the file
await app.send('Input.insertText', { text: '\n// my note\n' });
await sleep(500);
await block('driver');
await until(x => x['Phase shift LEG2']);
await typeIn('Phase shift LEG2', '180');
s = await until(x => /Save main\.cpp first/.test(x._notes ?? ''));
check(read() === original, 'main.cpp with unsaved edits: the file on disk is untouched');
check(/Save main\.cpp first/.test(s._notes ?? '') && s['Phase shift LEG2']?.origin === 'default', `  the setting is refused: "Save main.cpp first" (${(s._notes ?? '').match(/Save main[^|]*/)?.[0]})`);
check(!await waitFor(`[...document.querySelectorAll('#theia-main-content-panel .view-line')].some(l => l.textContent.replace(/\\u00a0/g, ' ').includes('setPhaseShift(LEG2, 180);'))`, 1500),
    '  and nothing is written into the editor');
await shot('v6-unsaved.png');
await key('Escape');
await focusEditor();
await key('s', 2);
const saved = await untilFile(t => t.includes('// my note'));
if (!check(saved, 'Ctrl+S saves the note')) {
    await shot('v6-save-failed.png');
    console.log('  dialog:', await app.evaluate(`document.querySelector('.dialogBlock, .theia-dialog')?.textContent ?? 'none'`),
        '| active:', await app.evaluate(`document.activeElement?.className ?? ''`), '| file tail:', JSON.stringify(read().slice(-60)));
}
await block('driver');
await until(x => x['Phase shift LEG2']);
await typeIn('Phase shift LEG2', '180');
check(await untilFile(t => t.includes('setPhaseShift(LEG2, 180);') && t.includes('// my note')), '  then the setting is written and saved, the note kept');
fs.writeFileSync(MAIN, original);
await until(x => x['Phase shift LEG2']?.origin === 'default');

// --- 4. each setting changes only its own line --------------------------------------------------------------------
const one = async (label, act, test) => {
    const before = read();
    await act();
    const ok = await untilFile(t => t !== before && test(t));
    // The save refreshes the code reading, which redraws the Inspector: wait for it to settle before the next field.
    for (let prev = '', end = Date.now() + 4000; Date.now() < end; await sleep(300)) {
        const now = JSON.stringify(await settings());
        if (now === prev) { break; }
        prev = now;
    }
    const dd = diff(before, read());
    if (!check(ok && dd.before.length <= 1 && dd.after.length === 1, `${label}: one line (${JSON.stringify(dd.before)} → ${JSON.stringify(dd.after)})`)) {
        console.log('  notes:', (await settings())._notes, '| refusal:', await app.evaluate(`document.querySelector('.ownstudio-canvas-refusal')?.textContent ?? ''`));
    }
};
await one('Legs → boost (the list)', () => choose('Legs', 'boost'), t => t.includes('initBoost(ALL);'));
await one('Frequency 100k', () => typeIn('Frequency', '100k'), t => t.includes('shield.power.setFrequency(100000);'));
await one('Phase shift LEG2 90', () => typeIn('Phase shift LEG2', '90'), t => t.includes('setPhaseShift(LEG2, 90);'));
await block('controller');
await until(x => x['Control period']);
await one('Control period 200 µs, written once in its declaration', () => typeIn('Control period', '200'), t => /static uint32_t control_task_period = 200;/.test(t));
check(read().includes('task.createCritical(loop_critical_task, control_task_period);'), '  the task line itself is untouched');
await block('power');
await until(x => x.Capacitor);
await one('Capacitor → disconnected (the list)', () => choose('Capacitor', 'disconnected'), t => t.includes('disconnectCapacitor(ALL);'));
await shot('v6-power.png');
// In Lab too.
await app.clickOn('[id="shell-tab-ownstudio.left.lab"]');
await sleep(800);
await block('driver');
await until(x => x['Dead time']);
await one('Lab: dead time 150', () => typeIn('Dead time', '150'), t => t.includes('setDeadTime(ALL, 150, 150);'));
await app.clickOn('[id="shell-tab-explorer-view-container"]');
await sleep(800);

// --- 5. refused, the file untouched --------------------------------------------------------------------------------
await block('driver');
await until(x => x.Frequency);
let before = read();
await typeIn('Frequency', '10k');
s = await until(x => /below/.test(x._notes ?? ''));
check(/10 kHz is below the \d+ kHz the board's timer can make/.test(s._notes ?? '') && read() === before, `a frequency below the board's is refused, with the reason (${(s._notes ?? '').match(/10 kHz[^|]*/)?.[0]})`);
await key('Escape');
await typeIn('Dead time', 'fast');
s = await until(x => /not a dead time/.test(x._notes ?? ''));
check(/"fast" is not a dead time/.test(s._notes ?? '') && read() === before, '  text that is not a value is refused');
await key('Escape');
const half = before.replace('shield.sensors.enableDefaultTwistSensors();', 'shield.sensors.enableDefaultTwistSensors();\n    shield.power.setPhaseShift(LEG2, ');
check(half !== before, '  (the file made half-written: a call left open in setup_routine())');
fs.writeFileSync(MAIN, half);
await sleep(1500);
await block('driver');
await until(x => x['Dead time']);
await typeIn('Dead time', '120');
s = await until(x => /Not written: main\.cpp has an error at line \d+/.test(x._notes ?? ''));
check(/Not written: main\.cpp has an error at line \d+/.test(s._notes ?? ''), `a main.cpp that does not read is refused (${(s._notes ?? '').match(/Not written[^|]*/)?.[0]})`);
check(/main\.cpp has an error at line \d+: showing the last version that read/.test(s._notes ?? ''), '  the Inspector shows the last reading and says so');
check(read() === half, '  and the half-written file is not touched');
await shot('v6-refused.png');
fs.writeFileSync(MAIN, original);

check(!exceptions.length, `no browser exception${exceptions.length ? `: ${exceptions.join(' | ')}` : ''}`);
console.log(failures ? `${failures} failed` : 'all passed');
app.close();
process.exit(failures ? 1 : 0);
