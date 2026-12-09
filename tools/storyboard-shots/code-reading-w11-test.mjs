// SPDX-License-Identifier: LGPL-2.1-only
// W11 (#100, ADR 0037): the code reading, as the canvas shows it.
//   tools/storyboard-shots/run.sh <port> <setup> code-reading-w11-test.mjs <setup> [shots dir]
// On a copy of Luiz's trial setup (initBuck in setup_routine()), real mouse and keyboard:
// 1. main.cpp saved with an error (a call left open) and initBuck changed to initBoost: the canvas keeps the last
//    reading (buck), greyed, "main.cpp has an error at line N: showing the last version that read"; a setting typed
//    is refused, "Not written: …", the file untouched.
// 2. Fixed and saved: the greying goes and the canvas follows the code (boost).
// 3. main.cpp with unsaved changes: a setting is refused, "Save main.cpp first"; after Ctrl+S it is written and saved,
//    and the write is a dot on the timeline.
// Never switches power on.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { connect, waitForWindow, sleep } from './cdp.mjs';

const [port, setup, shots = '/data/ownstudio/build/slice3/w11-shots'] = process.argv.slice(2);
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

const original = read();
const stale = () => app.evaluate(`document.querySelector('.ownstudio-canvas')?.dataset.codeStale ?? ''`);
const banner = () => app.evaluate(`document.querySelector('.ownstudio-canvas-stale')?.textContent ?? ''`);
const dotCount = `Number(document.querySelector('.ownstudio-timeline-body')?.dataset.dots ?? 0)`;

await app.clickOn('[id="shell-tab-explorer-view-container"]');
await waitFor(`!!document.querySelector('.react-flow__node[data-id="board"]')`, 30000);
await app.doubleClickOn('.react-flow__node[data-id="board"]');
check(await waitFor(`!!document.querySelector('.ownstudio-inside-view')`), 'double-clicking the Twist opens its inside');
await block('driver');
let s = await until(x => x.Legs?.value === 'buck');
check(s.Legs?.value === 'buck' && s.Legs?.origin === 'code', `the code reading: Legs buck, from main.cpp (${s.Legs?.value}, ${s.Legs?.origin})`);
check(!await stale(), '  not greyed');

// --- 1. saved with an error ------------------------------------------------------------------------------------------
const broken = original.replace('shield.power.initBuck(ALL);', 'shield.power.initBoost(ALL);\n    shield.power.setPhaseShift(LEG2, ');
check(broken !== original, '(main.cpp saved with initBoost and a call left open)');
fs.writeFileSync(MAIN, broken);
const errorLine = broken.split('\n').findIndex(l => l.includes('setPhaseShift(LEG2, ')) + 1;
const at = await waitFor(`document.querySelector('.ownstudio-canvas')?.dataset.codeStale`, 10000);
check(Math.abs(Number(at) - errorLine) <= 1, `the canvas is greyed, the error at line ${at} (the open call is on ${errorLine})`);
check(/main\.cpp has an error at line \d+: showing the last version that read\./.test(await banner()), `  it says so: "${await banner()}"`);
await block('driver');
s = await until(x => /showing the last version that read/.test(x._notes ?? ''));
check(s.Legs?.value === 'buck', `  the last reading that read is kept: Legs ${s.Legs?.value}, not boost`);
check(/showing the last version that read/.test(s._notes ?? ''), '  the Inspector says so too');
check(await app.evaluate(`getComputedStyle(document.querySelector('.ownstudio-inside-view')).opacity`) < 1, '  the inside is drawn greyed');
await shot('w11-stale.png');
let before = read();
await typeIn('Dead time', '120');
s = await until(x => /Not written: main\.cpp has an error at line/.test(x._notes ?? ''));
check(/Not written: main\.cpp has an error at line \d+\. Fix it, save, and try again\./.test(s._notes ?? ''), `a setting typed is refused (${(s._notes ?? '').match(/Not written[^|]*/)?.[0]})`);
check(read() === before, '  the file is untouched');
await shot('w11-refused.png');
await key('Escape');

// --- 2. fixed and saved ------------------------------------------------------------------------------------------------
fs.writeFileSync(MAIN, broken.replace('\n    shield.power.setPhaseShift(LEG2, ', ''));
check(!!await waitFor(`!document.querySelector('.ownstudio-canvas')?.dataset.codeStale`, 10000), 'fixed and saved: the greying goes');
check(!await banner(), '  and the sentence');
await block('driver');
s = await until(x => x.Legs?.value === 'boost');
check(s.Legs?.value === 'boost', `  the canvas follows the code: Legs ${s.Legs?.value}`);
fs.writeFileSync(MAIN, original);
s = await until(x => x.Legs?.value === 'buck');
check(s.Legs?.value === 'buck', '  (put back: buck)');

// --- 3. unsaved changes ------------------------------------------------------------------------------------------------
await focusEditor();
await key('End', 2);       // Ctrl+End
await app.send('Input.insertText', { text: '\n// my note\n' });
await sleep(500);
await block('driver');
await until(x => x['Dead time']);
await typeIn('Dead time', '120');
s = await until(x => /Save main\.cpp first/.test(x._notes ?? ''));
check(/Save main\.cpp first/.test(s._notes ?? ''), `with unsaved changes a setting is refused (${(s._notes ?? '').match(/Save main[^|]*/)?.[0]})`);
check(read() === original, '  the file is untouched');
await shot('w11-save-first.png');
await key('Escape');
await focusEditor();
await key('s', 2);
check(await untilFile(t => t.includes('// my note')), 'Ctrl+S saves');
const codeDots = `document.querySelectorAll('.ownstudio-timeline-dot[data-event="code"]').length`;
const dots = await app.evaluate(dotCount);
const before3 = await app.evaluate(codeDots);
await block('driver');
await until(x => x['Dead time']);
await typeIn('Dead time', '120');
check(await untilFile(t => /setDeadTime\(ALL, 120, 120\);/.test(t) && t.includes('// my note')), 'then the setting is written and saved');
const more = await waitFor(`${dotCount} > ${dots} && ${dotCount}`, 15000);
const code = await waitFor(`${codeDots} > ${before3} && ${codeDots}`, 5000);
check(!!more && !!code, `  and it is a code dot on the timeline (dots ${dots} → ${more}, code dots ${before3} → ${code})`);
await shot('w11-written.png');
fs.writeFileSync(MAIN, original);

check(!exceptions.length, `no browser exception${exceptions.length ? `: ${exceptions.join(' | ')}` : ''}`);
console.log(failures ? `${failures} failed` : 'all passed');
app.close();
process.exit(failures ? 1 : 0);
