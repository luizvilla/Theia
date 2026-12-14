// SPDX-License-Identifier: LGPL-2.1-only
// V10 (#78, frame 22, Q275): two checklists in the Lab, the canvas tint and the fidelity chips. With the real app, on
// a copy of Luiz's trial (10 Ω on LOW1, 33 Ω on LOW2) with today's two-leg plant:
// 1. The Lab's panel: Procedures, then the Experiment checklist, then the Simulation checklist, each with its Run.
//    Experiment is selected at first: the Lab's tint, no chips. The status bar counts both lists.
// 2. Clicking the Simulation list selects it: the canvas turns the simulation's green, the board's inside carries the
//    five chips, and a chip's detail is in the Inspector. Also after going to Design and Code and back.
// 3. Each line of the Simulation list turns red for its own cause and only that line (control.cpp broken, a calculated
//    period, boost, the source deleted on the canvas), and green again once put back. The source deleted turns the
//    Experiment list's Sources button grey too, for its own cause (on its hover).
// 4. Running from a list selects it: Simulate in the Lab with Experiment selected selects Simulation (the run is cancelled).
//   tools/storyboard-shots/run.sh <port> <setup> v10-test.mjs <setup> [shots dir]
// Never switches power on: "Run on the board" is never pressed.
import * as fs from 'node:fs';
import * as path from 'node:path';
import { connect, sleep, waitForWindow } from './cdp.mjs';

const [port, setup, shots = '/data/ownstudio/build/slice2/shots'] = process.argv.slice(2);
fs.mkdirSync(shots, { recursive: true });
const app = await connect(port);
const exceptions = [];
await app.send('Runtime.enable');
app.on('Runtime.exceptionThrown', e => exceptions.push(e.exceptionDetails?.exception?.description ?? e.exceptionDetails?.text));
const consoleErrors = [];
app.on('Runtime.consoleAPICalled', e => { if (e.type === 'error') { consoleErrors.push(e.args.map(a => a.value ?? a.description).join(' ').slice(0, 400)); } });
await waitForWindow(app);
await sleep(5000);
await app.send('Page.bringToFront');
let failures = 0;
const check = (ok, line) => { if (!ok) { failures++; } console.log(`${ok ? 'ok  ' : 'FAIL'} ${line}`); return ok; };
const until = async (read, ok, ms = 15000) => { let v; for (const end = Date.now() + ms; Date.now() < end; await sleep(250)) { v = await read(); if (ok(v)) { break; } } return v; };
const shot = async name => { await sleep(500); fs.writeFileSync(path.join(shots, name), await app.screenshot()); };
const q = s => JSON.stringify(s);
const MAIN = path.join(setup, 'src/main.cpp'), CONTROL = path.join(setup, 'src/control.cpp');
const main0 = fs.readFileSync(MAIN, 'utf8'), control0 = fs.readFileSync(CONTROL, 'utf8');

/** Both lists as the panel shows them: which is selected, and each line's label → ok. */
const lists = () => app.evaluate(`JSON.stringify(Object.fromEntries([...document.querySelectorAll('[data-lab-list]')].map(l => [l.dataset.labList, {
    selected: l.dataset.selected === 'true', ready: l.dataset.ready === 'true',
    red: [...l.querySelectorAll('[data-check]')].filter(c => c.dataset.ok !== 'true').map(c => c.dataset.check),
    lines: Object.fromEntries([...l.querySelectorAll('[data-check]')].map(c => [c.dataset.check, (c.textContent.trim() + ' · ' + c.dataset.hover).replace(/\\s+/g, ' ').trim()])) }])))`).then(JSON.parse);
const order = () => app.evaluate(`[...document.querySelectorAll('#theia-left-content-panel .ownstudio-lab-panel > .ownstudio-panel-head, #theia-left-content-panel [data-lab-list] > .ownstudio-panel-head, #theia-left-content-panel [data-run-list]')]
    .map(e => e.textContent.trim()).join(' | ')`);
const canvasState = () => app.evaluate(`(() => { const c = document.querySelector('#ownstudio\\\\.canvas');
    return JSON.stringify({ tint: c?.style.getPropertyValue('--ownstudio-canvas').trim(), list: c?.dataset.canvasList ?? '', workbench: c?.dataset.workbench,
        chips: Object.fromEntries([...document.querySelectorAll('.ownstudio-inside-block')].map(b => [b.dataset.block, b.dataset.chip])) }); })()`).then(JSON.parse);
const status = () => app.evaluate(`[...document.querySelectorAll('#theia-statusBar .element')].map(e => e.textContent.trim()).find(t => /experiment \\d/.test(t)) ?? ''`);
const inspector = () => app.evaluate(`JSON.stringify(Object.fromEntries([...document.querySelectorAll('#ownstudio\\\\.inspector .ownstudio-field')]
    .map(f => [f.dataset.fieldLabel, f.querySelector('b, input, select')?.value ?? f.querySelector('b')?.textContent ?? ''])))`).then(JSON.parse);
/** Clicks an element after scrolling it into view, as a user scrolls the panel first. */
const press = async sel => { await app.evaluate(`document.querySelector(${q(sel)})?.scrollIntoView({ block: 'center' }); true`); await sleep(200); return app.clickOn(sel); };
/** Switches workbench and waits until it has; a click that lands while the last switch is still going is made again. */
const workbench = async id => {
    const now = () => app.evaluate('document.body.dataset.ownstudioWorkbench ?? ""');
    for (let attempt = 0; attempt < 3 && await now() !== id; attempt++) {
        await app.clickOn(`[id="shell-tab-${id === 'code' ? 'explorer-view-container' : `ownstudio.left.${id}`}"]`);
        await until(now, v => v === id, 5000);
    }
    await sleep(800);
};
const LAB = '#2a2419', SIM = '#16301f', CHIPS = { power: 'both legs', measurement: 'ideal', feeder: 'not simulated', driver: 'simplified', controller: 'control.cpp' };

// --- 1. the panel; Experiment selected at first ----------------------------------------------------------------------
await workbench('lab');
await app.evaluate(`document.querySelector('#theia-bottom-content-panel [id="shell-tab-ownstudio.canvas"]')?.click(); true`);
let l = await until(lists, v => v.simulation && v.simulation.red.length === 0, 30000);
const o = await order();
check(o === 'Procedures | Experiment checklist | Run on the board | Simulation checklist | Run on the simulator', `the panel, in frame 22's order: ${o}`);
check(l.experiment?.selected && !l.simulation?.selected, 'Experiment is selected at first');
check(l.simulation.ready && JSON.stringify(l.simulation.lines) === JSON.stringify({
    circuit: 'Circuit · 30 V on HIGH, 10 Ω on LOW1, 33 Ω on LOW2', control: 'Control code · control.cpp compiles',
    settings: 'Settings · 200 kHz, 100 ns, 100 µs', coverage: 'Coverage · all the code uses is simulated', procedure: 'Procedure · Capture: reference step · ready' }),
`the Simulation checklist, all green: ${Object.values(l.simulation.lines).join(' / ')}`);
await app.doubleClickOn('.react-flow__node[data-id="board"]');
let c = await until(canvasState, v => Object.keys(v.chips).length === 5);
check(c.tint === LAB && c.list === 'experiment' && Object.values(c.chips).every(t => !t), `the Lab's tint and no chips (${JSON.stringify(c)})`);
let s = await status();
check(/^experiment \d\/7 · simulation 5\/5$/.test(s), `the status bar counts both lists: "${s}"`);
await shot('v10-experiment.png');

// --- 2. the Simulation list selected: tint, chips, a chip's detail; across workbenches --------------------------------
await press('[data-lab-list="simulation"] .ownstudio-panel-head');
l = await until(lists, v => v.simulation.selected);
c = await until(canvasState, v => v.tint === SIM);
check(l.simulation.selected && !l.experiment.selected, 'clicking the Simulation checklist selects it');
check(c.tint === SIM && c.list === 'simulation', `  the canvas turns the simulation's green (${c.tint})`);
check(JSON.stringify(c.chips) === JSON.stringify(CHIPS), `  the five chips: ${Object.values(c.chips).join(', ')}`);
await app.clickOn('.ownstudio-inside-block[data-block="measurement"]');
const rows = await until(inspector, v => v['In simulation']);
check(rows['In simulation'] === 'simplified' && rows['V_LOW1, I_LOW1, V_HIGH'] === 'ideal, 100 µs' && rows['Not simulated'] === 'gain, offset, 12 bits',
    `  Measurement's chip in the Inspector: ${JSON.stringify(rows)}`);
await shot('v10-frame22.png');
for (const away of ['design', 'code']) {
    await workbench(away);
    const there = await until(canvasState, v => v.workbench === away);
    if (there.workbench !== away) { await shot(`v10-debug-${away}.png`); }
    check(there.tint !== SIM && Object.values(there.chips).every(t => !t), `in ${away}: its own tint, no chips (${JSON.stringify(there)})`);
    await workbench('lab');
    c = await until(canvasState, v => v.tint === SIM);
    l = await lists();
    check(c.tint === SIM && JSON.stringify(c.chips) === JSON.stringify(CHIPS) && l.simulation.selected, `  back in the Lab from ${away}: still the Simulation list, its tint and chips`);
}

// --- 3. each line red for its own cause ---------------------------------------------------------------------------------
const red = async (label, change, restore, line, sentence) => {
    change();
    const v = await until(lists, x => x.simulation.red.length > 0, 20000);
    check(v.simulation.red.join() === line && sentence.test(v.simulation.lines[line]), `${label}: only ${line} turns red: ${v.simulation.lines[line]}`);
    restore();
    const back = await until(lists, x => x.simulation.red.length === 0, 20000);
    check(back.simulation.red.length === 0, `  put back, all green again${back.simulation.red.length ? ` (red: ${back.simulation.red})` : ''}`);
};
const at = control0.split('\n').findIndex(t => t.trim().startsWith('return '));
await red('control.cpp broken', () => fs.writeFileSync(CONTROL, control0.split('\n').map((t, i) => i === at ? t.replace('return ', 'retrun ') : t).join('\n')),
    () => fs.writeFileSync(CONTROL, control0), 'control', new RegExp(`^Control code · src/control\\.cpp:${at + 1}: .*retrun`));
const task = main0.match(/task\.createCritical\(loop_critical_task, ([^)]+)\);/);
await red('a calculated period', () => fs.writeFileSync(MAIN, main0.replace(task[0], `task.createCritical(loop_critical_task, 2 * ${task[1]});`)),
    () => fs.writeFileSync(MAIN, main0), 'settings', /^Settings · main\.cpp:\d+ calculates the control period/);
await red('boost', () => fs.writeFileSync(MAIN, main0.replace('shield.power.initBuck(ALL);', 'shield.power.initBoost(ALL);')),
    () => fs.writeFileSync(MAIN, main0), 'coverage', /^Coverage · main\.cpp:115 sets boost: not simulated yet/);
await app.clickOn('#theia-bottom-content-panel [id="shell-tab-ownstudio.canvas"]').catch(() => {});
const breadcrumb = await app.evaluate(`!!document.querySelector('.ownstudio-inside-breadcrumb button')`);
if (breadcrumb) { await app.clickOn('.ownstudio-inside-breadcrumb button'); await sleep(800); }
const before = (await lists()).experiment;
await app.clickOn('.react-flow__node[data-id="dc-source"] .ownstudio-node-head');
await sleep(300);
for (const type of ['keyDown', 'keyUp']) { await app.send('Input.dispatchKeyEvent', { type, key: 'Delete', code: 'Delete', windowsVirtualKeyCode: 46 }); }
l = await until(lists, v => v.simulation.red.includes('circuit'));
check(l.simulation.red.join() === 'circuit' && /Add a source on HIGH/.test(l.simulation.lines.circuit), `the source deleted: only Circuit turns red in the Simulation list: ${l.simulation.lines.circuit}`);
check(l.experiment.red.includes('sources') && l.experiment.lines.sources !== before.lines.sources && /Connect a configured DC source to HIGH/.test(l.experiment.lines.sources),
    `  and the Experiment list's Sources, for its own cause (its hover): "${before.lines.sources}" becomes "${l.experiment.lines.sources}"`);
await shot('v10-red.png');
for (const type of ['keyDown', 'keyUp']) { await app.send('Input.dispatchKeyEvent', { type, key: 'z', code: 'KeyZ', windowsVirtualKeyCode: 90, modifiers: 2 }); }
l = await until(lists, v => v.simulation.red.length === 0);
check(l.simulation.red.length === 0, '  Ctrl+Z: the source is back, all green');

// --- 4. running from a list selects it -----------------------------------------------------------------------------------
await press('[data-lab-list="experiment"] .ownstudio-panel-head');
const again = await until(lists, v => v.experiment.selected);
if (!again.experiment.selected) { await shot('v10-debug-experiment.png'); }
const tint = await until(canvasState, v => v.tint === LAB);
check(again.experiment.selected && tint.tint === LAB, `clicking Experiment selects it again, the Lab's tint (${again.experiment.selected}, ${JSON.stringify(tint)})`);
await press('[data-run-target="simulator"]');
l = await until(lists, v => v.simulation.selected);
check(l.simulation.selected && (await until(canvasState, v => v.tint === SIM)).tint === SIM, 'Simulate selects the Simulation list, and the tint follows');
const cancel = await until(() => app.evaluate(`[...document.querySelectorAll('button')].some(b => b.textContent.trim().endsWith('Cancel'))`), v => v, 20000);
if (cancel) { await app.evaluate(`[...document.querySelectorAll('button')].find(b => b.textContent.trim().endsWith('Cancel')).click(); true`); }
await sleep(1500);

fs.writeFileSync(MAIN, main0);
fs.writeFileSync(CONTROL, control0);
check(!exceptions.length, `no browser exception${exceptions.length ? `: ${exceptions.join(' | ')}` : ''}`);
if (consoleErrors.length) { console.log(`console errors:\n${consoleErrors.slice(0, 10).join('\n')}`); }
console.log(failures ? `${failures} failed` : 'all passed');
app.close();
process.exit(failures ? 1 : 0);
