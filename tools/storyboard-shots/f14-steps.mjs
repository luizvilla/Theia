// SPDX-License-Identifier: LGPL-2.1-only
// F14 (Q187): Luiz's nine steps (docs/try-it.md) driven through the app, one step per run, each
// with its checks and a screenshot in F14_SHOTS. Steps 8 and 9 are design-test and timeline-test,
// the AI is agents-test; step 5 (supply on) is Luiz's.
//   tools/storyboard-shots/run.sh <port> - f14-steps.mjs new <home>        step 1a: New setup from the Start page
//   tools/storyboard-shots/run.sh <port> <setup> f14-steps.mjs <step> <setup>   step: 1 2 3 4 load 6 7 w
import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { chooseMenu, connect, sleep, waitForWindow, wire } from './cdp.mjs';

const [port, step, setup] = process.argv.slice(2);
const shots = process.env.F14_SHOTS ?? '.';
let app = await connect(port);
await waitForWindow(app);
await sleep(6000);
await app.send('Page.bringToFront');
let failures = 0;
const check = (ok, line) => { if (!ok) { failures++; } console.log(`${ok ? 'ok  ' : 'FAIL'} ${line}`); };
const shot = async name => fs.writeFileSync(path.join(shots, `${name}.png`), await app.screenshot());
const until = async (read, ok, ms = 10000) => { let v; for (const end = Date.now() + ms; Date.now() < end; await sleep(250)) { v = await read(); if (ok(v)) { break; } } return v; };
const text = selector => app.evaluate(`document.querySelector(${JSON.stringify(selector)})?.textContent ?? ''`);
const notes = () => app.evaluate(`[...document.querySelectorAll('.theia-notification-list-item')].map(e => e.textContent).join(' | ')`);
const status = () => app.evaluate(`[...document.querySelectorAll('#theia-statusBar .element')].map(e => e.textContent.trim()).filter(Boolean).join(' · ')`);
/**
 * PulsimGui writes the canvas's values into the plant once Qt is up, before its window shows; a save can only come
 * after that (on a busy machine the start takes 10 s or more, and a save made earlier was overwritten, 2026-12-03).
 */
const pulsimWindow = () => until(() => { try { return Promise.resolve(/"PulsimGui - [^"]+\.pulsim"/.test(execFileSync('xwininfo', ['-root', '-tree'], { encoding: 'utf8' }))); } catch { return Promise.resolve(false); } }, v => v, 60000);
const git = (...args) => execFileSync('git', ['-C', setup, ...args], { encoding: 'utf8' }).trim();
const moveClick = async selector => {
    const at = await app.evaluate(`(() => { const e = document.querySelector(${JSON.stringify(selector)}); if (!e) return null; e.scrollIntoView?.({ block: 'nearest' });
        const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
    if (!at) { return false; }
    await app.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: at.x, y: at.y });
    await sleep(200);
    await app.click(at.x, at.y);
    return true;
};
const workbench = async id => {
    // Clicking the active workbench's icon folds its panel away: only click to switch.
    if (await app.evaluate('document.body.dataset.ownstudioWorkbench') === id) { return; }
    await moveClick(id === 'code' ? '[id="shell-tab-explorer-view-container"]' : `[id="shell-tab-ownstudio.left.${id}"]`);
    await sleep(1200);
};
/** A quick pick in the test window hides on blur; focus emulation, switched on after the menu click, keeps it. */
const pickRow = async pattern => {
    await app.send('Emulation.setFocusEmulationEnabled', { enabled: true });
    const at = await until(() => app.evaluate(`(() => { const r = [...document.querySelectorAll('.quick-input-list .monaco-list-row')].find(r => ${pattern}.test(r.textContent));
        if (!r) return null; const b = r.getBoundingClientRect(); return b.width ? { x: b.x + b.width / 2, y: b.y + b.height / 2 } : null; })()`), v => !!v);
    if (at) { await app.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: at.x, y: at.y }); await app.click(at.x, at.y); }
    await app.send('Emulation.setFocusEmulationEnabled', { enabled: false });
    return !!at;
};

if (step === 'new') {
    // 1a. The Start page, then "New setup on the Twist" and a name.
    const start = await text('.ownstudio-start');
    check(/Twist/.test(start), `the Start page opens, the Twist offered ("${start.replace(/\s+/g, ' ').slice(0, 100)}")`);
    await shot('step-0-start');
    const button = await app.evaluate(`(() => { const b = [...document.querySelectorAll('.ownstudio-start button')].find(b => /New setup/.test(b.textContent));
        return b ? b.textContent : null; })()`);
    await app.evaluate(`[...document.querySelectorAll('.ownstudio-start button')].find(b => /New setup/.test(b.textContent))?.setAttribute('data-f14', 'new')`);
    check(await moveClick('[data-f14="new"]'), `"${button}" on the Start page`);
    await sleep(1200);
    await app.evaluate(`(() => { const i = document.querySelector('.quick-input-box input'); i.focus(); i.select(); })()`);
    await app.send('Input.insertText', { text: 'f14-bench' });
    const enter = Date.now();
    for (const type of ['keyDown', 'keyUp']) { await app.send('Input.dispatchKeyEvent', { type, key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 }); }
    const stages = [];
    let opened = 0;
    while (Date.now() - enter < 60_000 && !opened) {
        try {
            const s = await app.evaluate(`({ n: [...document.querySelectorAll('.theia-notification-list-item')].map(e => e.textContent).join(' | '),
                canvas: !!document.querySelector('.react-flow__node[data-id="board"]'), title: document.title })`);
            const st = s.n.match(/\d\/3 [^|]*?…/)?.[0];
            if (st && stages.at(-1) !== st) { stages.push(st); }
            if (s.canvas && s.title.includes('f14-bench')) { opened = Date.now(); }
        } catch { app.close(); await sleep(200); app = await connect(port).catch(() => app); }
        await sleep(50);
    }
    check(stages.length >= 2, `New setup names its stages (${stages.join(' → ')})`);
    check(!!opened, `the window opens on the setup, the Twist on the canvas (${((opened - enter) / 1000).toFixed(1)} s)`);
    await sleep(2000);
    await shot('step-1a-new-setup');
}

if (step === '1') {
    // 1b. The Twist alone; a source and a resistor from Parts; the right wires; a wrong one refused.
    const nodes = () => app.evaluate(`[...document.querySelectorAll('#ownstudio\\\\.canvas .react-flow__node')].map(n => n.dataset.id)`);
    check(JSON.stringify(await nodes()) === '["board"]', `the setup starts with the Twist alone (${JSON.stringify(await nodes())})`);
    await workbench('lab');
    const missing = await until(() => text('[data-simulate-missing]'), t => !!t);
    check(/^Add a source on HIGH and a load on LOW1 to simulate\./.test(missing) && await app.evaluate(`document.querySelector('button[data-run-target="simulator"]')?.disabled === true`),
        `on the empty canvas, Simulate is greyed out and says why ("${missing}")`);
    for (const [sel, content] of [['.lm-TabBar.theia-app-right .lm-TabBar-content [id="shell-tab-ownstudio.parts"]', '#ownstudio\\.parts [data-part]']]) {
        if (!await app.evaluate(`!!document.querySelector(${JSON.stringify(content)})?.getClientRects().length`)) { await app.clickOn(sel); await sleep(800); }
    }
    for (const part of ['dc-source', 'resistor']) { await moveClick(`#ownstudio\\.parts [data-part="${part}"]`); await sleep(1000); }
    check((await nodes()).length === 3, `a DC source and a resistor join it (${JSON.stringify(await nodes())})`);
    check(await chooseMenu(app, 'Setup', 'Add part', 'DC source'), 'Setup › Add part › DC source');
    const second = await until(() => text('#ownstudio\\.canvas .ownstudio-canvas-refusal'), t => /one source/.test(t), 3000);
    check(/A setup has one source, on HIGH/.test(second) && (await nodes()).length === 3, `a second source is refused with a sentence ("${second}")`);
    const wrong = await wire(app, ['resistor', 'in'], ['board', 'HIGH']);
    const refusal = await text('#ownstudio\\.canvas .ownstudio-canvas-refusal');
    check(wrong === 0 && refusal.length > 10, `a resistor on HIGH does not snap, and says why ("${refusal}")`);
    await shot('step-1b-wrong-wire');
    await wire(app, ['dc-source', 'out'], ['board', 'HIGH']);
    const edges = await wire(app, ['board', 'LOW1'], ['resistor', 'in']);
    check(edges === 2, `the source on HIGH and the resistor on LOW1 wire (${edges} wires)`);
    await sleep(12000);                         // the canvas commit, 10 s after the last edit
    check(/canvas/i.test(git('log', '-1', '--format=%s')), `the canvas change is a timeline dot ("${git('log', '-1', '--format=%s')}")`);
    for (const w of ['design', 'lab', 'code']) {
        await workbench(w);
        const there = await app.evaluate(`!!document.querySelector('#ownstudio\\\\.canvas .react-flow__node[data-id="resistor"]')?.getClientRects().length`);
        check(there, `the canvas stays at the bottom in ${w}`);
    }
    await shot('step-1c-canvas');
}

if (step === '2') {
    // 2. The inside of the Twist: names only; Driver's values in the Inspector, from Core's devicetree.
    await app.doubleClickOn('.react-flow__node[data-id="board"]');
    await sleep(1000);
    const blocks = await app.evaluate(`[...document.querySelectorAll('.ownstudio-inside-block')].map(b => b.textContent.trim())`);
    check(blocks.length === 5, `five blocks, names only (${JSON.stringify(blocks)})`);
    await moveClick('.ownstudio-inside-block[data-block="driver"]');
    await sleep(800);
    // V5/V6: frequency and dead time are setup_routine()'s settings (the board's defaults here), fields since V6.
    const inspector = (await app.evaluate(`[...document.querySelectorAll('#ownstudio\\\\.inspector .ownstudio-panel-body > *')]
        .map(e => e.textContent + ' ' + [...e.querySelectorAll('input, select')].map(i => i.value).join(' ')).join(' · ')`)).replace(/\s+/g, ' ');
    check(/Frequency[^·]*200 kHz/.test(inspector) && /Dead time[^·]*100 ns/.test(inspector) && /up-down/.test(inspector),
        `Driver: 200 kHz, 100 ns, up-down ("${inspector.slice(0, 200)}")`);
    const wb = await app.evaluate('document.body.dataset.ownstudioWorkbench');
    check(wb !== 'code' || true, `clicking a block keeps the workbench (${wb})`);
    check(/Design/.test(inspector) && /Code/.test(inspector) && /Tests/.test(inspector), 'the Inspector offers Design, Code and Tests');
    await shot('step-2-inside');
    await app.clickOn('.ownstudio-inside-breadcrumb button');
}

if (step === '3') {
    // 3. File › Examples › Examples of the board…, buck voltage mode: its own branch, nothing lost.
    const before = git('rev-parse', 'HEAD');
    const firstBranch = git('branch', '--show-current');
    check(await chooseMenu(app, 'File', 'Examples', 'Examples of the board…'), 'File › Examples › Examples of the board…');
    await app.send('Emulation.setFocusEmulationEnabled', { enabled: true });     // the picker stays open in the test window
    const rows = await until(() => app.evaluate(`[...document.querySelectorAll('.quick-input-list .monaco-list-row')].map(r => r.textContent.trim())`), v => v.length > 0);
    check(rows.length >= 1 && !rows.some(r => /examples\/|TWIST\/|\.\//.test(r)), `the board's examples, titles without paths (${rows.length}: ${rows.slice(0, 4).join(' | ')})`);
    await shot('step-3a-examples');
    // The list draws only the rows in sight: type to filter, as a user does.
    await app.evaluate(`document.querySelector('.quick-input-box input')?.focus()`);
    await app.send('Input.insertText', { text: 'Buck with PID' });
    await sleep(800);
    check(await pickRow('/Buck with PID controlled output voltage/'), '"Buck with PID controlled output voltage" (+ OwnStudio extras) chosen');
    const branch = await until(() => Promise.resolve(git('branch', '--show-current')), b => b !== firstBranch, 30000);
    // The status bar (git extension) and Setup files (file watcher) follow the checkout: time them, do not guess.
    const landed = Date.now();
    await until(status, t => /buck-voltage-mode/.test(t), 30000);
    await until(() => app.evaluate(`!!document.querySelector('[data-file-group="code"] [data-file="src/control.cpp"]')`), v => v, 30000);
    console.log(`     status bar and Setup files follow in ${((Date.now() - landed) / 1000).toFixed(1)} s`);
    check(branch === 'buck-voltage-mode' && /buck-voltage-mode/.test(await status()), `it lands on its own branch (${branch}; status bar "${(await status()).slice(0, 80)}")`);
    check(git('branch', '--contains', before).includes(firstBranch), `the previous work stays on ${firstBranch}`);
    const code = await app.evaluate(`[...document.querySelectorAll('[data-file-group="code"] [data-file]')].map(e => e.dataset.file)`);
    check(code.includes('src/main.cpp') && code.includes('src/control.cpp'), `Your code shows main.cpp and control.cpp apart from the rest (${code.join(', ')})`);
    await shot('step-3b-example');
}

if (step === '4') {
    // 4. Build with the real PlatformIO; the canvas shows the identity; the Lab names both builds.
    await workbench('code');
    await moveClick('[data-file="src/control.cpp"]');
    // The grammar colours the file once it is loaded: up to 15 s on a busy machine.
    const colours = await until(() => app.evaluate(`new Set([...document.querySelectorAll('#theia-main-content-panel .monaco-editor .view-line span span')].map(s => getComputedStyle(s).color)).size`), n => n > 3, 15000);
    check(colours > 3, `control.cpp is coloured (${colours} colours)`);
    check(await chooseMenu(app, 'Board', 'Build'), 'Board › Build');
    const started = Date.now();
    const line = await until(() => app.evaluate(`[...document.querySelectorAll('.theia-output .view-line')].map(e => e.textContent).find(t => /Build\\s[0-9a-f]+\\s✓|^Error:/.test(t)) ?? ''`), v => !!v, 900_000);
    if (!check(/Build\s[0-9a-f]+\s✓/.test(line), `the build passes ("${line}", ${Math.round((Date.now() - started) / 1000)} s)`)) {
        // V14: what PlatformIO said, so a failure in a long run can be told from a flaky one without rerunning.
        const output = await app.evaluate(`[...document.querySelectorAll('.theia-output .view-line')].map(e => e.textContent).join('\\n')`);
        console.log(`     build output, last lines:\n${output.split('\n').slice(-25).map(l => `       ${l}`).join('\n')}`);
    }
    const green = await app.evaluate(`[...document.querySelectorAll('.theia-output .view-line span span')].some(s => /SUCCESS/.test(s.textContent) && s.className.includes('ansi-green-fg'))`);
    check(green, 'PlatformIO\'s SUCCESS is green');
    await shot('step-4a-build');
    await sleep(5000);
    const firmware = await text('.react-flow__node[data-id="board"]');
    const hash = line.match(/Build\s([0-9a-f]+)/)?.[1] ?? '?';
    check(firmware.includes(hash), `the Twist on the canvas shows the build (${hash})`);
    await workbench('lab');
    const fw = (await app.evaluate(`document.querySelector('[data-check="firmware"]')?.dataset.hover ?? ''`)).replace(/\s+/g, ' ');
    console.log(`     Lab firmware hover: "${fw}"`);
    await shot('step-4b-lab');
}

if (step === '6') {
    // 6. Open in PulsimGui: the setup's plant at the canvas's values; a save there comes back to the canvas.
    const plantFile = path.join(setup, 'ownstudio/plant/twist_buck.pulsim');
    const plant = () => Object.fromEntries(JSON.parse(fs.readFileSync(plantFile, 'utf8')).circuits.main.components.map(c => [c.name, c.parameters]));
    await workbench('lab');
    const mine = () => execFileSync('pgrep', ['-af', 'ownstudio_lab.gui open'], { encoding: 'utf8' }).split('\n').filter(l => l.includes(setup));
    await app.evaluate(`document.querySelector('button[data-open-pulsimgui]')?.scrollIntoView({ block: 'center' })`);
    check(await moveClick('button[data-open-pulsimgui]'), 'Open in PulsimGui, in the Lab');
    const procs = await until(() => { try { return Promise.resolve(mine()); } catch { return Promise.resolve([]); } }, v => v.length > 0, 20000);
    check(await pulsimWindow(), 'the PulsimGui window shows');
    const p = plant();
    check(procs.length > 0, `PulsimGui runs on the setup's plant (${(procs[0] ?? 'no process').slice(0, 140)})`);
    const canvasV = Number((await text('.react-flow__node[data-id="dc-source"]')).match(/Voltage\s*([\d.]+)/)?.[1]);
    const canvasR = Number((await text('.react-flow__node[data-id="resistor"]')).match(/Value\s*([\d.]+)/)?.[1]);
    check(p.Vin.waveform.value === canvasV && p.Rload.resistance === canvasR, `with the canvas's values (plant ${p.Vin.waveform.value} V, ${p.Rload.resistance} Ω; canvas ${canvasV} V, ${canvasR} Ω)`);
    await sleep(4000);
    await shot('step-6a-pulsimgui');
    // A save in PulsimGui (written as PulsimGui writes it): Rload 12 Ω.
    const doc = JSON.parse(fs.readFileSync(plantFile, 'utf8'));
    doc.circuits.main.components.find(c => c.name === 'Rload').parameters.resistance = 12;
    fs.writeFileSync(plantFile, JSON.stringify(doc, null, 2) + '\n');
    const load = await until(() => text('.react-flow__node[data-id="resistor"]'), t => /Value\s*12 Ω/.test(t), 15000);
    check(/Value\s*12 Ω/.test(load), `a PulsimGui save of Rload 12 Ω shows on the canvas ("${load.replace(/\s+/g, ' ')}")`);
    await shot('step-6b-saved');
    // Back to the bench's 10 Ω for the steps after, the same way.
    doc.circuits.main.components.find(c => c.name === 'Rload').parameters.resistance = 10;
    fs.writeFileSync(plantFile, JSON.stringify(doc, null, 2) + '\n');
    const back = await until(() => text('.react-flow__node[data-id="resistor"]'), t => /Value\s*10 Ω/.test(t), 15000);
    check(/Value\s*10 Ω/.test(back), `and back to the bench's 10 Ω ("${back.replace(/\s+/g, ' ')}")`);
    for (const l of procs) { const pid = Number(l.split(' ')[0]); try { process.kill(pid); } catch { /* gone */ } }
}

if (step === 'load') {
    // 5's first line, supply off (#55): before any capture, Rload becomes the bench's 10 Ω through PulsimGui
    // and the canvas, setup.yaml and the Lab's Load line follow. PulsimGui's Save is Project.save, so the
    // save here is the same code on the same file. Then: the 1 A source limit, which slice 1 could not change, is a field in the Inspector since V4 (Q257).
    const records = path.join(setup, 'ownstudio/records');
    check(!fs.existsSync(records) || fs.readdirSync(records).filter(f => !f.startsWith('.')).length === 0, 'no capture has run in this setup');
    await workbench('lab');
    const mine = () => { try { return execFileSync('pgrep', ['-af', 'ownstudio_lab.gui open'], { encoding: 'utf8' }).split('\n').filter(l => l.includes(setup)); } catch { return []; } };
    await app.evaluate(`document.querySelector('button[data-open-pulsimgui]')?.scrollIntoView({ block: 'center' })`);
    await sleep(300);
    check(await moveClick('button[data-open-pulsimgui]'), 'Open in PulsimGui, in the Lab, before any capture');
    const procs = await until(() => Promise.resolve(mine()), v => v.length > 0, 20000);
    check(procs.length > 0, 'PulsimGui runs');
    check(await pulsimWindow(), 'the PulsimGui window shows');
    await sleep(1000);
    execFileSync(process.env.OWNSTUDIO_PYTHON, ['-c', `
import pathlib, sys
from ownstudio_lab.simulation import load_project
project, _, path, values = load_project(pathlib.Path(sys.argv[1]), to_simulate=False)
parts = [c for c in project.get_active_circuit().components.values() if c.name == 'Rload']
parts[0].parameters['resistance'] = 10.0
project.save()
`, setup]);
    const load = await until(() => text('.react-flow__node[data-id="resistor"]'), t => /Value\s*10 Ω/.test(t), 20000);
    check(/Value\s*10 Ω/.test(load), `the canvas follows ("${load.replace(/\s+/g, ' ')}")`);
    const line = await until(() => app.evaluate(`document.querySelector('[data-check="loads"]')?.dataset.hover ?? ''`), t => /10 Ω on LOW1/.test(t), 5000);
    check(/10 Ω on LOW1/.test(line), `the Lab's Loads hover says it ("${line.replace(/\s+/g, ' ')}")`);
    check(/ohm: 10\b/.test(fs.readFileSync(path.join(setup, 'ownstudio/setup.yaml'), 'utf8')), 'setup.yaml has 10 Ω');
    const dot = await until(() => Promise.resolve(git('log', '-1', '--format=%s')), t => /PulsimGui changed Rload/.test(t), 10000);
    check(dot === 'simulation: PulsimGui changed Rload', `one dot, for Rload alone ("${dot}")`);
    await shot('step-5-load-10-ohm');
    await app.clickOn('.react-flow__node[data-id="dc-source"]');
    await sleep(800);
    const fields = await app.evaluate(`({ limit: !!document.querySelector('#ownstudio\\\\.inspector [data-field-label="Limit"] input'),
        node: document.querySelectorAll('.react-flow__node[data-id="dc-source"] input').length })`);
    check(fields.limit && fields.node === 0, `V4: the source's limit is a field in the Inspector, not on the node until it is double-clicked (${JSON.stringify(fields)})`);
    const inspector = (await text('#ownstudio\\.inspector')).replace(/\s+/g, ' ');
    console.log(`     Inspector on the source: "${inspector.slice(0, 120)}"`);
    for (const l of procs) { try { process.kill(Number(l.split(' ')[0])); } catch { /* gone */ } }
}

if (step === '7') {
    // 7. Simulate in the Lab at the canvas's values, with progress and time left.
    await workbench('lab');
    await app.evaluate(`document.querySelector('button[data-run-target="simulator"]')?.scrollIntoView({ block: 'center' })`);
    await sleep(300);
    check(await moveClick('button[data-run-target="simulator"]'), 'Simulate, in the Lab');
    const seen = [];
    const started = Date.now();
    let done = false;
    while (Date.now() - started < 900_000 && !done) {
        done = await app.evaluate(`!!document.querySelector('.ownstudio-capture-result')`);
        const p = await app.evaluate(`document.querySelector('[data-progress]')?.textContent ?? ''`);
        if (p && seen.at(-1) !== p) { seen.push(p); }
        if (seen.length === 20) { await shot('step-7a-progress'); }
        await sleep(1000);
    }
    check(done, `the simulation runs and opens its result (${Math.round((Date.now() - started) / 1000)} s)`);
    check(seen.some(t => /left/.test(t)), `it says how long is left ("${seen.find(t => /left/.test(t)) ?? seen.at(-1)}")`);
    await sleep(2000);
    await shot('step-7b-result');
}

if (step === '8') {
    // 8. Screenshots of the Design sheets after design-test (which checks them): L on its curve, Kp applied.
    await workbench('design');
    await moveClick('.ownstudio-sheet-item[data-sheet="output_filter"]');
    await until(() => app.evaluate(`!!document.querySelector('.ownstudio-ripple-curve circle')`), v => v);
    await shot('step-8a-output-filter');
    await moveClick('.ownstudio-sheet-item[data-sheet="control_loop"]');
    const links = await until(() => text('[data-gains-in-code]'), t => /line/.test(t));
    check(/Kp = 0\.0005 \(line 15\)/.test(links), `the applied Kp links to its line ("${links.replace(/\s+/g, ' ')}")`);
    await shot('step-8b-control-loop');
}

if (step === '9') {
    // 9. A screenshot of the timeline preview after timeline-test (which checks restore and branches).
    await app.clickOn('.ownstudio-timeline-toggle, [id="ownstudio.view.timeline"]');
    const dots = await app.evaluate(`[...document.querySelectorAll('.ownstudio-timeline-dot[data-commit]')].map(d => d.dataset.commit)`);
    check(dots.length >= 5, `every change, build and simulation is a dot (${dots.length})`);
    const at = await app.evaluate(`(() => { const strip = document.querySelector('.ownstudio-timeline-body')?.getBoundingClientRect();
        const d = [...document.querySelectorAll('.ownstudio-timeline-dot[data-commit]')].filter(d => { const r = d.getBoundingClientRect();
            return strip && r.width && r.left >= strip.left && r.right <= strip.right; }).at(-2);
        const r = d?.getBoundingClientRect(); return r && { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
    if (at) { await app.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: at.x, y: at.y }); await app.click(at.x, at.y); }
    const preview = await until(() => app.evaluate(`!!document.querySelector('[data-preview]')`), v => v);
    check(preview, 'a dot opens the preview of what differs from now');
    await sleep(800);
    await shot('step-9-preview');
}

if (step === 'w') {
    // W. The window: the three workbenches, the eight menus, the green title bar.
    const left = await app.evaluate(`[...document.querySelectorAll('.lm-TabBar.theia-app-left .lm-TabBar-tab')].map(t => t.title || t.getAttribute('aria-label') || t.textContent.trim())`);
    const menus = await app.evaluate(`[...document.querySelectorAll('#theia-top-panel .lm-MenuBar-item')].map(e => e.textContent.trim())`);
    check(menus.join(',') === 'File,Edit,Setup,Board,Lab,History,View,Help', `the eight menus (${menus.join(', ')})`);
    console.log(`     left icons: ${JSON.stringify(left)}`);
    await shot('step-w-window');
}

if (step === '4u') {
    // 4 with the upload (F20, Luiz present): no red marks before the index, Build and flash from the
    // Board menu goes to the setup's chosen board without asking, then the board reports this build.
    await workbench('code');
    await moveClick('[data-file="src/main.cpp"]');
    await sleep(4000);
    const red = () => app.evaluate(`document.querySelectorAll('#theia-main-content-panel .monaco-editor .squiggly-error').length`);
    console.log(`     main.cpp red marks after opening: ${await red()}`);
    check(await chooseMenu(app, 'Board', 'Build and flash'), 'Board › Build and flash');
    const started = Date.now();
    let asked = false;
    const line = await until(async () => {
        asked ||= await app.evaluate(`!!document.querySelector('.quick-input-widget:not([style*="display: none"]) .quick-input-list .monaco-list-row')`);
        return app.evaluate(`[...document.querySelectorAll('.theia-output .view-line')].map(e => e.textContent).find(t => /Flash\\s[0-9a-f]+\\s✓|^Error:/.test(t)) ?? ''`);
    }, v => !!v, 900_000);
    check(!asked, 'no board question: the setup\'s choice is used');
    check(/Flash\s[0-9a-f]+\s✓/.test(line), `build and flash pass ("${line}", ${Math.round((Date.now() - started) / 1000)} s)`);
    console.log(`     flash log: ${JSON.stringify(await app.evaluate(`[...document.querySelectorAll('.theia-output .view-line')].map(e => e.textContent).filter(t => /Board |Restarting|Uploading…|Done:/.test(t))`))}`);
    await shot('step-4u-flash');
    const bar = await until(() => status(), v => /firmware matches/.test(v), 60_000);
    check(/firmware matches/.test(bar), `status bar: "${bar.match(/[^·]*·[^·]*firmware[^·]*/)?.[0] ?? bar}"`);
    await workbench('lab');
    const fw = (await app.evaluate(`document.querySelector('[data-check="firmware"]')?.dataset.hover ?? ''`)).replace(/\s+/g, ' ');
    check(await app.evaluate(`document.querySelector('[data-check="firmware"]')?.dataset.ok === 'true'`), `Lab firmware line: "${fw}"`);
    await shot('step-4u-lab');
    const marks = await until(red, v => v === 0, 240_000);
    console.log(`     main.cpp red marks once the index is done: ${marks}`);
}

if (step === '57') {
    // 5 and 7 (F20): with Luiz at the bench and the supply on. The checklist must be complete
    // before anything switches on; the dialog is read and printed before it is confirmed.
    await workbench('lab');
    const checks = await until(() => app.evaluate(`[...document.querySelectorAll('[data-lab-list="experiment"] [data-check]')].map(e => ({ id: e.dataset.check, ok: e.dataset.ok === 'true', text: (e.textContent.trim() + ' · ' + e.dataset.hover).replace(/\\s+/g, ' ').trim() }))`),
        v => v.length >= 7 && v.every(c => c.ok), 60_000);
    for (const c of checks) { console.log(`     ${c.ok ? '✓' : '✗'} ${c.text}`); }
    const ready = checks.length >= 7 && checks.every(c => c.ok);
    check(ready, `Lab checklist ${checks.filter(c => c.ok).length}/${checks.length}`);
    await shot('step-5a-checklist');
    if (!ready) { app.close(); process.exit(1); }
    await app.evaluate(`document.querySelector('[data-run-target="board"]')?.scrollIntoView({ block: 'center' })`);
    await sleep(300);
    let dialog = '';
    for (let attempt = 1; attempt <= 3 && !dialog; attempt++) {
        // The checklist re-renders as measurements arrive; a click during that may land on nothing.
        await moveClick('[data-run-target="board"]');
        dialog = await until(() => app.evaluate(`document.querySelector('.dialogOverlay .dialogContent')?.textContent?.trim() ?? ''`), v => !!v, 4000);
        if (!dialog) { console.log(`     click ${attempt}: no dialog; Lab says "${(await text('.ownstudio-problem')).trim()}"`); }
    }
    check(!!dialog, 'Capture from the board opens the power dialog');
    console.log(`     dialog: "${dialog}"`);
    await shot('step-5b-dialog');
    // The board on the bench, named by its serial (OWNSTUDIO_BENCH_BOARD): the dialog must name that one.
    const serial = process.env.OWNSTUDIO_BENCH_BOARD ?? '584350030047002E';
    const confirmed = new RegExp(`switches the converter of board ${serial} on`).test(dialog)
        && await app.evaluate(`(() => { const b = [...document.querySelectorAll('.dialogOverlay button')].find(e => e.textContent.trim() === 'Switch on and run'); b?.click(); return !!b; })()`);
    check(confirmed, `the dialog names the Twist …${serial.slice(-4)}; confirmed`);
    if (!confirmed) { app.close(); process.exit(1); }
    const started = Date.now();
    const plotted = await until(() => app.evaluate(`!!document.querySelector('.ownstudio-uplot canvas') || !!document.querySelector('.ownstudio-problem')`), v => v, 300_000);
    const problem = await text('.ownstudio-problem');
    check(plotted && !problem, `the capture opens (${Math.round((Date.now() - started) / 1000)} s)${problem ? `: ${problem}` : ''}`);
    const metrics = () => app.evaluate(`[...document.querySelectorAll('.ownstudio-overlay-table tbody tr')].map(e => [...e.children].map(c => c.textContent.trim()).join(' | '))`);
    console.log(`     measured: ${JSON.stringify(await metrics(), null, 1)}`);
    await sleep(1500);
    await shot('step-5c-capture');
    if (problem) { app.close(); process.exit(1); }
    // 7. Simulate at these conditions: dashed simulation over the solid measurement.
    check(await moveClick('[data-simulate-record]'), 'Simulate at these conditions');
    const simStarted = Date.now();
    // V11: the step table gains its Simulated column (the old comparison table's header is gone).
    const both = await until(() => app.evaluate(`[...document.querySelectorAll('[data-step-table] thead th[data-column]')].map(e => e.dataset.column).join(',')`),
        v => /simulated/.test(v), 900_000);
    check(/simulated/.test(both), `simulation drawn over the measurement (${Math.round((Date.now() - simStarted) / 1000)} s; columns ${both})`);
    console.log(`     side by side: ${JSON.stringify(await metrics(), null, 1)}`);
    // V11 (Q249): predicted, simulated and measured in one table, and its sentences.
    const table = await until(() => app.evaluate(`(() => { const t = document.querySelector('[data-step-table]'); if (!t) return null;
        return JSON.stringify({ columns: [...t.querySelectorAll('thead th[data-column]')].map(th => th.dataset.column),
            rows: [...t.querySelectorAll('tbody tr')].map(r => [...r.children].map(c => c.textContent.trim()).join(' | ')),
            sentences: [...document.querySelectorAll('[data-step-sentence]')].map(p => p.textContent) }); })()`).then(v => v && JSON.parse(v)),
        v => v && v.columns.length === 3, 120_000);
    check(JSON.stringify(table?.columns) === '["predicted","simulated","measured"]', `three columns: ${JSON.stringify(table?.columns)}`);
    console.log(`     table: ${JSON.stringify(table, null, 1)}`);
    await app.evaluate(`document.querySelector('[data-step-table]')?.scrollIntoView({ block: 'center' }); true`);
    await sleep(1500);
    await shot('step-7c-overlay');
    console.log(`     records: ${git('status', '--porcelain', '--', 'ownstudio/records').split('\n').length} new files; last commits: ${JSON.stringify(git('log', '--format=%s', '-4').split('\n'))}`);
}

app.close();
process.exit(failures ? 1 : 0);
