// SPDX-License-Identifier: LGPL-2.1-only
// T9 (#98, ADR 0036): the Blocks view of the critical task, a read-only pilot.
//
// 1 In Code, main.cpp: "View as blocks" above loop_critical_task() opens the panel beside the code; before any check
//   its budget bar says "no check yet"; every line of the critical task is in a block (Power API calls named, if C-shaped,
//   an OWN_TIMING section holding its blocks, the rest grey C++).
// 2 A Timing check: the panel refreshes; each block's time is the record's, and they add up to its total; the bar fills.
// 3 A click on a block selects its C++ lines.
// 4 The code changed on disk (as after a save and build): the panel follows.
//
// Usage: OWNSTUDIO_STORYBOARD_BOARD=1 OWNSTUDIO_STORYBOARD_FLASH_SETS_BUILD=1 run.sh <port> <setup copy> tools/storyboard-shots/t9-blocks-view-test.mjs <setup copy> <output folder>
// The fake Twist only: never a real board; nothing here powers anything.
import fs from 'node:fs';
import path from 'node:path';
import { connect, waitForWindow, sleep, chooseMenu, buildAndFlash } from './cdp.mjs';

const [port, setup, shots = '/tmp/t9'] = process.argv.slice(2);
if (!process.env.OWNSTUDIO_STORYBOARD_BOARD) { console.log('FAIL OWNSTUDIO_STORYBOARD_BOARD must be set: the fake Twist only'); process.exit(2); }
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
    for (const end = Date.now() + timeout; Date.now() < end; await sleep(150)) {
        const value = await app.evaluate(expression).catch(() => undefined);
        if (value) { return value; }
    }
    return undefined;
};
const json = expression => app.evaluate(`JSON.stringify(${expression})`).then(JSON.parse);
const shot = async name => { await sleep(500); fs.writeFileSync(path.join(shots, name), await app.screenshot()); };
const key = async (k, modifiers = 0, code = k) => {
    for (const type of ['keyDown', 'keyUp']) {
        await app.send('Input.dispatchKeyEvent', { type, key: k, code, modifiers,
            windowsVirtualKeyCode: k.length === 1 ? k.toUpperCase().charCodeAt(0) : (k === 'Enter' ? 13 : 0) });
    }
};
const PANEL = '[id="ownstudio.blocks"]';
const EDITOR = `[...document.querySelectorAll('#theia-main-content-panel .monaco-editor')].find(e => e.offsetParent && e.getBoundingClientRect().height > 100)`;

// The critical task's lines with code, from the file itself (the function's braces matched).
const taskLines = text => {
    const lines = text.split('\n');
    const start = lines.map((l, i) => /^\s*void\s+loop_critical_task\s*\(\s*\)\s*(\{|$)/.test(l) && !/;\s*$/.test(l) ? i : -1).filter(i => i >= 0).at(-1);
    let depth = 0, opened = false, end = start;
    for (let i = start; i < lines.length; i++) {
        for (const c of lines[i].replace(/\/\/.*$/, '')) { if (c === '{') { depth++; opened = true; } if (c === '}') { depth--; } }
        if (opened && depth === 0) { end = i; break; }
    }
    const code = [];
    for (let i = start + 1; i < end; i++) {
        if (/[^\s{};]/.test(lines[i].replace(/\/\/.*$/, '').replace(/\/\*.*?\*\//g, '').replace(/^\s*\*.*$/, ''))) { code.push(i + 1); }
    }
    return { def: start + 1, code };
};

const main = path.join(setup, 'src', 'main.cpp');
const original = fs.readFileSync(main, 'utf8');
const observer = type => `void loop_critical_task()\n{\n    {   OWN_TIMING("observer");\n        ${type} x_hat[4] = {0};\n        x_hat[0] += 1.0;\n        x_hat[1] += x_hat[0];\n    }\n`;
fs.writeFileSync(main, original.replace('void loop_critical_task()\n{\n', observer('double')));
const { def, code } = taskLines(fs.readFileSync(main, 'utf8'));

// 1. In Code, the lens, the panel.
await app.evaluate(`document.querySelectorAll('.theia-notification-list-item .codicon-close').forEach(b => b.click()); true`);
await app.clickOn('[id="shell-tab-ownstudio.left.code"]');
await sleep(1500);
await key('p', 2, 'KeyP'); await sleep(1200);
await app.send('Input.insertText', { text: 'src/main.cpp' }); await sleep(2500);
await key('Enter'); await sleep(2500);
await waitFor(`!!(${EDITOR})`);
const at = await app.evaluate(`(() => { const r = (${EDITOR}).getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + 40 }; })()`);
await app.click(at.x, at.y); await sleep(400);
await key('p', 2, 'KeyP'); await sleep(1000);
await app.send('Input.insertText', { text: `:${def - 6}` }); await sleep(800);
await key('Enter'); await sleep(1500);
const lensAt = await waitFor(`(() => { const a = [...(${EDITOR}).querySelectorAll('.codelens-decoration a')].find(a => a.textContent.includes('View as blocks'));
    const r = a?.getBoundingClientRect(); const e = (${EDITOR}).getBoundingClientRect();
    return r && r.y > e.y && r.bottom < e.bottom ? JSON.stringify({ x: r.x + 20, y: r.y + r.height / 2 }) : ''; })()`, 15000);
if (!lensAt) {
    console.log('     lenses: ' + await app.evaluate(`JSON.stringify([...(${EDITOR})?.querySelectorAll('.codelens-decoration') ?? []].map(d => d.textContent))`));
    console.log('     lines: ' + await app.evaluate(`JSON.stringify([...(${EDITOR})?.querySelectorAll('.line-numbers') ?? []].map(d => d.textContent).slice(0, 3))`));
    await shot('t9-00-no-lens.png');
}
check(!!lensAt, '"View as blocks" above loop_critical_task()');
if (lensAt) { const p = JSON.parse(lensAt); await app.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: p.x, y: p.y }); await sleep(300); await app.click(p.x, p.y); }
check(!!await waitFor(`!!document.querySelector('${PANEL} [data-blocks-file]')?.offsetParent`, 10000), 'the Blocks panel opens beside the code');
const editorLeft = await app.evaluate(`(${EDITOR})?.getBoundingClientRect().x ?? 0`);
const panelLeft = await app.evaluate(`document.querySelector('${PANEL}').getBoundingClientRect().x`);
check(panelLeft > editorLeft, `beside it, on its right (${Math.round(editorLeft)} < ${Math.round(panelLeft)})`);
let level = await app.evaluate(`document.querySelector('${PANEL} [data-budget-level]')?.dataset.budgetLevel + ' ' + document.querySelector('${PANEL} [data-budget-level]')?.textContent`);
check(/^none no check yet$/.test(level), `before any check: "${level}"`);
const top = await json(`[...document.querySelectorAll('${PANEL} .ownstudio-block-task > [data-lines]')].map(b => b.dataset.lines)`);
const covered = new Set(top.flatMap(r => { const [a, b] = r.split('-').map(Number); return Array.from({ length: b - a + 1 }, (_, i) => a + i); }));
const missing = code.filter(l => !covered.has(l));
check(code.length > 20 && missing.length === 0, `every line of the critical task is in a block (${code.length} lines, missing: ${missing.join(', ') || 'none'})`);
const kinds = await json(`[...document.querySelectorAll('${PANEL} [data-block-kind]')].map(b => b.dataset.blockKind + ':' + b.dataset.blockLabel)`);
check(kinds.includes('section:observer') && kinds.some(k => /^api:Read I1_LOW → I1_low_value$/.test(k)) && kinds.some(k => /^api:(Duty cycle|Start PWM|Stop PWM|PWM )/.test(k))
    && kinds.some(k => /^branch:if \(mode != POWERMODE\)$/.test(k)) && kinds.some(k => /^cpp:/.test(k)),
    `named API blocks, a C-shaped if, the section, grey C++ (${kinds.length} blocks)`);
const grey = kinds.filter(k => k.startsWith('cpp:')).length, named = kinds.filter(k => k.startsWith('api:')).length;
console.log(`     ${named} named blocks, ${grey} grey C++ blocks: ${kinds.join(' | ')}`);
await shot('t9-01-no-check.png');

// 2. A Timing check: the times, adding up. It starts only on a board that runs the setup's last build: build and flash first.
const flashed = await buildAndFlash(app, setup);
check(!!flashed, `Board › Build and flash: the board runs the edited code (${flashed})`);
check(await chooseMenu(app, 'Board', 'Timing check'), 'Board › Timing check');
await waitFor(`!!document.querySelector('.ownstudio-timing-dialog [data-timing-start]')`);
await app.clickOn('.ownstudio-timing-dialog [data-timing-start]');
const record = await waitFor(`document.querySelector('[id="ownstudio.timing"] [data-timing-record]')?.dataset.timingRecord ?? ''`, 60000);
check(!!record, `a check ran (${record})`);
level = await waitFor(`(() => { const l = document.querySelector('${PANEL} [data-budget-level]')?.dataset.budgetLevel; return l && l !== 'none' ? l : ''; })()`, 10000);
const rec = JSON.parse(fs.readFileSync(path.join(record, 'timing.json'), 'utf8'));
const shown = await json(`(() => { const p = document.querySelector('${PANEL}'); return {
    state: p.querySelector('[data-blocks-state]')?.dataset.blocksState, total: Number(p.querySelector('[data-total]')?.dataset.total),
    times: [...p.querySelectorAll('[data-us]')].map(b => ({ kind: b.dataset.blockKind, label: b.dataset.blockLabel, us: Number(b.dataset.us) })) }; })()`);
const segs = rec.segments[shown.state] ?? [];
const recTotal = segs.reduce((a, s) => a + s.mean_us, 0);
const sum = shown.times.reduce((a, t) => a + t.us, 0);
check(level === 'over' && /RUN/.test(shown.state), `the panel refreshed after the check: ${shown.state}, over budget`);
check(Math.abs(sum - recTotal) < 0.05 && Math.abs(shown.total - recTotal) < 0.01, `the block times add up to the record's total (${sum.toFixed(2)} = ${recTotal.toFixed(2)} µs)`);
const obs = shown.times.find(t => t.label === 'observer');
check(!!obs && Math.abs(obs.us - segs.find(s => s.name === 'observer').mean_us) < 0.01, `the section's time is the record's (${obs?.us} µs)`);
await shot('t9-02-times.png');

// 3. A click selects the C++ lines.
const READ = 'Read I1_LOW → I1_low_value';
const duty = await app.evaluate(`document.querySelector('${PANEL} [data-block-label="${READ}"]')?.dataset.lines ?? ''`);
await app.clickOn(`${PANEL} [data-block-label="${READ}"]`);
await sleep(1200);
const selectedLine = fs.readFileSync(main, 'utf8').split('\n')[Number(duty.split('-')[0]) - 1] ?? '';
const selection = await waitFor(`(() => { const t = [...document.querySelectorAll('#theia-statusBar .element')].map(e => e.textContent.trim()).find(t => /^Ln \\d+, Col \\d+/.test(t)); return t ?? ''; })()`, 5000);
check(/shield\.sensors\.getLatestValue\(I1_LOW\)/.test(selectedLine) && new RegExp(`^Ln ${Number(duty.split('-')[1]) + 1}, Col 1\\b`).test(selection ?? '')
    && await app.evaluate(`document.querySelectorAll('#theia-main-content-panel .monaco-editor .selected-text').length`) > 0
    && await app.evaluate(`!!document.querySelector('${PANEL}')?.offsetParent`),
    `a click selects its lines (${duty}: ${selection})`);
check(await app.evaluate(`!!document.querySelector('${PANEL} [data-block-label="${READ}"].selected')`), 'the block is drawn selected');
await shot('t9-03-selected.png');

// 4. The code changed (saved, as for a build): the panel follows.
fs.writeFileSync(main, original.replace('void loop_critical_task()\n{\n', observer('float')));
const follows = await waitFor(`[...document.querySelectorAll('${PANEL} [data-block-label="observer"] [data-block-kind="cpp"]')].some(b => b.textContent.startsWith('float x_hat'))`, 15000);
check(!!follows, 'the panel follows the code (float x_hat)');

fs.writeFileSync(main, original);
check(exceptions.length === 0, `no browser exception (${exceptions.slice(0, 2).join(' | ')})`);
console.log(failures ? `${failures} failed` : 'all passed');
process.exit(failures ? 1 : 0);
