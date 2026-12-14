// SPDX-License-Identifier: LGPL-2.1-only
// V14 (#82): slice 2's thread in one window, each step on what the last one left, as a student goes through it.
// On a copy of Luiz's trial (10 Ω on LOW1, 33 Ω on LOW2) with today's two-leg plant and the board's sheets:
// 1. The Lab: both checklists, the Simulation list all green; the wiring diagram is "a load on each leg".
// 2. Edit on the canvas, the code follows: the dead time typed as 200 in the Twist's Driver is written into
//    setup_routine(); the Simulation checklist and the simulator take it.
// 3. Edit in the code, the canvas follows: the same line typed as 150 in main.cpp and saved; the Inspector, the
//    checklist and the simulator follow.
// 4. The source set to 24 V on the canvas: the checklist and the wiring diagram follow.
// 5. Predict: L 45.8 µH typed in Design's Output filter sheet is a what-if, on the sheet and on the canvas.
// 6. Simulate: the result has Predicted and Simulated, says it used the what-if, ran at 24 V and the 150 ns.
// 7. Every refusal, each with its sentence, and put back: boost, current mode, a calculated period, LEG1 only with a
//    load on LOW2 (the Lab and the simulator say the same); control.cpp broken; a frequency below the board's, a word
//    for a value, a half-written setup_routine() (the file untouched); no source (no wiring diagram).
// 8. Lanes: an older dot restored and edited is a new branch; the line left is a lane; switched back to, its work is
//    all there; no commit is lost.
//   OWNSTUDIO_PYTHON=<venv python> tools/storyboard-shots/run.sh <port> <setup> thread2-test.mjs <setup> [shots dir]
// Never switches power on: "Run on the board" is never pressed.
import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { connect, sleep, waitForWindow } from './cdp.mjs';

const [port, setup, shots = '/data/ownstudio/build/slice2/shots'] = process.argv.slice(2);
fs.mkdirSync(shots, { recursive: true });
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..');
const git = (...args) => execFileSync('git', ['-C', setup, ...args], { encoding: 'utf8' }).trim();
// A setup made today has the board's sheets: the trial's are from before V1 and predict no step.
fs.cpSync(path.join(ROOT, 'boards/twist/design'), path.join(setup, 'ownstudio/design'), { recursive: true, filter: f => !f.includes('__pycache__') });
git('add', '-A', 'ownstudio/design');
git('-c', 'user.name=test', '-c', 'user.email=test@example.invalid', 'commit', '-qm', 'test: the board\'s sheets of today', '--allow-empty');

const app = await connect(port);
const exceptions = [];
await app.send('Runtime.enable');
app.on('Runtime.exceptionThrown', e => exceptions.push(e.exceptionDetails?.exception?.description ?? e.exceptionDetails?.text));
await waitForWindow(app);
await sleep(5000);
await app.send('Page.bringToFront');
let failures = 0;
const check = (ok, line) => { if (!ok) { failures++; } console.log(`${ok ? 'ok  ' : 'FAIL'} ${line}`); return ok; };
const until = async (read, ok, ms = 15000) => { let v; for (const end = Date.now() + ms; Date.now() < end; await sleep(250)) { v = await read(); if (ok(v)) { break; } } return v; };
const shot = async name => { await sleep(400); fs.writeFileSync(path.join(shots, name), await app.screenshot()); };
const q = s => JSON.stringify(s);
const INSPECTOR = '#ownstudio\\.inspector', CANVAS = '#ownstudio\\.canvas';
const MAIN = path.join(setup, 'src/main.cpp'), CONTROL = path.join(setup, 'src/control.cpp');
const read = () => fs.readFileSync(MAIN, 'utf8');
const commitsBefore = git('rev-list', '--all').split('\n');

// --- the user's hands ---------------------------------------------------------------------------------------------------
const box = sel => app.evaluate(`(() => { const e = document.querySelector(${q(sel)}); if (!e) return null; e.scrollIntoView({ block: 'nearest', inline: 'center' });
    const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
const pointer = (type, at, button = 'left', buttons = 0) => app.send('Input.dispatchMouseEvent', { type, x: at.x, y: at.y, button, buttons, clickCount: type === 'mouseMoved' ? 0 : 1 });
const click = async (sel, button = 'left') => {
    const at = await box(sel);
    if (!at) { return false; }
    await pointer('mouseMoved', at, 'none'); await sleep(100);
    await pointer('mousePressed', at, button, button === 'left' ? 1 : 2); await pointer('mouseReleased', at, button); await sleep(400);
    return true;
};
const KEYS = { Enter: 13, Escape: 27, End: 35, Delete: 46, a: 65, s: 83, z: 90 };
const key = async (k, modifiers = 0) => {
    for (const type of ['rawKeyDown', 'keyUp']) {
        await app.send('Input.dispatchKeyEvent', { type, key: k, code: k.length === 1 ? `Key${k.toUpperCase()}` : k, windowsVirtualKeyCode: KEYS[k], modifiers });
    }
    if (k === 'Enter') { await app.send('Input.dispatchKeyEvent', { type: 'char', key: 'Enter', text: '\r' }); }
    await sleep(350);
};
const typeIn = async (sel, text) => {
    if (!await click(sel)) { return false; }
    await key('a', 2);
    await app.send('Input.insertText', { text });
    await key('Enter');
    return true;
};
const workbench = async id => {
    const now = () => app.evaluate('document.body.dataset.ownstudioWorkbench ?? ""');
    for (let attempt = 0; attempt < 3 && await now() !== id; attempt++) {
        await app.clickOn(`[id="shell-tab-${id === 'code' ? 'explorer-view-container' : `ownstudio.left.${id}`}"]`);
        await until(now, v => v === id, 5000);
    }
    await sleep(800);
};
const canvasTab = () => app.evaluate(`document.querySelector('#theia-bottom-content-panel [id="shell-tab-ownstudio.canvas"]')?.click(); true`);
const outside = async () => { if (await app.evaluate(`!!document.querySelector('.ownstudio-inside-breadcrumb button')`)) { await app.clickOn('.ownstudio-inside-breadcrumb button'); await sleep(800); } };
const inside = async block => {
    if (!await app.evaluate(`!!document.querySelector('.ownstudio-inside-view')`)) {
        await until(() => app.evaluate(`!!document.querySelector('${CANVAS.replace('\\', '\\\\')} .react-flow__node[data-id="board"]')`), v => v, 30000);
        await app.doubleClickOn('.react-flow__node[data-id="board"]');
        await until(() => app.evaluate(`!!document.querySelector('.ownstudio-inside-view')`), v => v);
    }
    await app.clickOn(`.ownstudio-inside-block[data-block="${block}"]`);
    await sleep(400);
};

// --- what the window and the simulator say ------------------------------------------------------------------------------
const settings = () => app.evaluate(`(() => { const out = {};
    for (const row of document.querySelectorAll('${INSPECTOR.replace('\\', '\\\\')} .ownstudio-setting')) {
        const input = row.querySelector('input, select');
        out[row.dataset.fieldLabel] = { value: input ? input.value : row.querySelector('b')?.childNodes[0]?.textContent ?? '', origin: row.dataset.origin, line: row.dataset.line };
    }
    out._notes = [...document.querySelectorAll('${INSPECTOR.replace('\\', '\\\\')} .ownstudio-inspector-note, ${INSPECTOR.replace('\\', '\\\\')} .ownstudio-field')].map(n => n.textContent).join(' | ');
    return JSON.stringify(out); })()`).then(JSON.parse);
const lists = () => app.evaluate(`JSON.stringify(Object.fromEntries([...document.querySelectorAll('[data-lab-list]')].map(l => [l.dataset.labList, {
    selected: l.dataset.selected === 'true', red: [...l.querySelectorAll('[data-check]')].filter(c => c.dataset.ok !== 'true').map(c => c.dataset.check),
    lines: Object.fromEntries([...l.querySelectorAll('[data-check]')].map(c => [c.dataset.check, (c.textContent.trim() + ' · ' + c.dataset.hover).replace(/\\s+/g, ' ').trim()])) }])))`).then(JSON.parse);
const simulate = () => app.evaluate(`(() => { const b = document.querySelector('[data-run-target="simulator"]'); const s = document.querySelector('[data-simulate-refused]');
    return JSON.stringify({ text: b?.textContent.trim() ?? null, enabled: !!b && !b.disabled, sentence: s?.textContent ?? null }); })()`).then(JSON.parse);
const wiring = () => app.evaluate(`(() => { const img = document.querySelector('[data-wiring-diagram]');
    const svg = img ? decodeURIComponent(img.getAttribute('src').replace(/^data:image\\/svg\\+xml;charset=utf-8,/, '')) : '';
    const texts = [...new DOMParser().parseFromString(svg || '<svg/>', 'image/svg+xml').querySelectorAll('text')].map(t => t.textContent).filter(t => /Supply|Load/.test(t));
    return JSON.stringify({ title: document.querySelector('[data-wiring-template]')?.textContent ?? null, texts,
        reason: document.querySelector('[data-wiring-reason]')?.textContent ?? null, problem: document.querySelector('[data-wiring-problem]')?.textContent ?? null }); })()`).then(JSON.parse);
const python = script => {
    try {
        return execFileSync(process.env.OWNSTUDIO_PYTHON || 'python3', ['-c', script, setup],
            { encoding: 'utf8', env: { ...process.env, PYTHONPATH: path.join(ROOT, 'app/python') } }).trim().split('\n').pop();
    } catch (e) { return `error: ${String(e.stderr ?? e).trim().split('\n').pop()}`; }
};
/** The simulator on the setup as it is on disk: its refusal, or the period, frequency and LEG1 dead time it runs at. */
const simulator = () => python('import json,sys\nfrom ownstudio_lab.simulation import Harness, SimulationError\n'
    + 'try:\n    h = Harness(sys.argv[1])\nexcept SimulationError as e:\n    print(json.dumps({"refused": str(e)}, separators=(",", ":"))); sys.exit()\n'
    + 'print(json.dumps({"period_us": round(h.q["control_period_s"] * 1e6, 3), "khz": h.q["switching_freq_Hz"] / 1e3,'
    + ' "dead_ns": [round(v * 1e9) for v in h.settings.dead_time_s["LEG1"]]}, separators=(",", ":"))); h.close()');
const strip = () => app.evaluate(`JSON.stringify((() => { const t = document.querySelector('#ownstudio\\\\.timeline');
    return { line: t?.querySelector('[data-current]')?.dataset.lane ?? null, lanes: [...(t?.querySelectorAll('.ownstudio-timeline-lane') ?? [])].map(r => r.dataset.lane) }; })())`).then(JSON.parse);

// --- 1. the Lab ---------------------------------------------------------------------------------------------------------
await workbench('lab');
await canvasTab();
let l = await until(lists, v => v.simulation && v.simulation.red.length === 0, 30000);
check(l.experiment?.selected && l.simulation?.red.length === 0, `the Lab: both checklists, Experiment selected, the Simulation list all green (${Object.values(l.simulation?.lines ?? {}).join(' / ')})`);
await app.evaluate(`document.querySelector('[data-wiring-open]')?.scrollIntoView({ block: 'center' }); true`);
check(await click('[data-wiring-open]'), '"Wiring diagram" under the Experiment checklist');
let w = await until(wiring, v => v.title === 'buck, a load on each leg', 30000);
check(w.title === 'buck, a load on each leg' && !w.problem, `  the trial's: ${w.title}, ${w.texts.join(' | ')}`);
await shot('thread2-1-lab.png');

// --- 2. edit on the canvas, the code follows ------------------------------------------------------------------------------
await canvasTab();
await inside('driver');
let s = await until(settings, x => x['Dead time']);
check(s['Dead time']?.value === '100 ns' && s['Dead time']?.origin === 'default', `inside the Twist, the Driver's dead time: the board's 100 ns (${s['Dead time']?.value})`);
await typeIn(`${INSPECTOR} [data-field-label="Dead time"] input`, '200');
const written = await until(read, t => t.includes('setDeadTime(ALL, 200, 200);'));
check(written.includes('shield.power.setDeadTime(ALL, 200, 200);'), 'typed 200: setup_routine() has the line, saved');
l = await until(lists, v => /200 ns/.test(v.simulation.lines.settings ?? ''));
check(/200 ns/.test(l.simulation.lines.settings ?? ''), `  the Simulation checklist takes it: ${l.simulation.lines.settings}`);
let sim = simulator();
check(/"dead_ns":\[200,200\]/.test(sim), `  and the simulator (${sim})`);

// --- 3. edit in the code, the canvas follows ------------------------------------------------------------------------------
await click(`${INSPECTOR} [data-field-label="Dead time"] .ownstudio-code-link`);
const line = String(read().split('\n').findIndex(t => t.includes('setDeadTime(ALL, 200, 200);')) + 1);
const opened = await until(() => app.evaluate(`document.querySelector('#theia-main-content-panel .monaco-editor .active-line-number')?.textContent.trim() ?? ''`), v => v === line);
check(opened === line, `the line's link opens main.cpp on line ${line}`);
await key('End', 8);         // Shift+End: the cursor is at the start of the line
await app.send('Input.insertText', { text: '    shield.power.setDeadTime(ALL, 150, 150);' });
await sleep(800);
check(read().includes('setDeadTime(ALL, 200, 200);'), '  typed 150, not saved: the file still has 200');
await key('s', 2);
check((await until(read, t => t.includes('setDeadTime(ALL, 150, 150);'))).includes('setDeadTime(ALL, 150, 150);'), '  Ctrl+S saves it');
s = await until(settings, x => x['Dead time']?.value === '150 ns');
check(s['Dead time']?.value === '150 ns' && s['Dead time']?.line === line, `  the Inspector follows: ${s['Dead time']?.value}, main.cpp:${s['Dead time']?.line}`);
l = await until(lists, v => /150 ns/.test(v.simulation.lines.settings ?? ''));
check(/150 ns/.test(l.simulation.lines.settings ?? ''), `  and the checklist: ${l.simulation.lines.settings}`);
sim = simulator();
check(/"dead_ns":\[150,150\]/.test(sim), `  and the simulator (${sim})`);
await shot('thread2-3-code.png');

// --- 4. the source on the canvas ------------------------------------------------------------------------------------------
await canvasTab();
await outside();
// Back from main.cpp the canvas needs a moment: wait for the source and its Voltage field before typing.
const sourceHead = `${CANVAS} .react-flow__node[data-id="dc-source"] .ownstudio-node-head`;
const voltageField = `${INSPECTOR} [data-field-label="Voltage"] input`;
await until(() => box(sourceHead), v => !!v, 30000);
for (let attempt = 0; attempt < 3 && !await box(voltageField); attempt++) {
    await click(sourceHead);
    await until(() => box(voltageField), v => !!v, 5000);
}
check(await typeIn(voltageField, '24'), 'the source\'s Voltage in the Inspector, back from main.cpp');
l = await until(lists, v => /^Circuit · 24 V on HIGH/.test(v.simulation.lines.circuit ?? ''));
check(/^Circuit · 24 V on HIGH/.test(l.simulation.lines.circuit ?? ''), `the source set to 24 V: ${l.simulation.lines.circuit}`);
w = await until(wiring, v => v.texts.includes('Supply 24 V · limit 1 A'), 30000);
check(w.texts.includes('Supply 24 V · limit 1 A'), `  the wiring diagram follows: ${w.texts.join(' | ')}`);

// --- 5. predict -----------------------------------------------------------------------------------------------------------
await workbench('design');
await until(() => app.evaluate(`!!document.querySelector('.ownstudio-sheet-item[data-sheet="output_filter"]')`), v => v, 20000);
await app.clickOn('.ownstudio-sheet-item[data-sheet="output_filter"]');
await until(() => app.evaluate(`!!document.querySelector('[data-field="L"] input.ownstudio-number')`), v => v, 30000);
await app.evaluate(`(() => { const i = document.querySelector('[data-field="L"] input.ownstudio-number'); i.scrollIntoView({ block: 'center' }); i.focus(); i.select(); })()`);
await app.send('Input.insertText', { text: '45.8u' });
await key('Enter');
const banner = await until(() => app.evaluate(`document.querySelector('[data-what-if-banner]')?.textContent ?? ''`), v => /45\.8 µH/.test(v), 20000);
check(/What-if: L 45\.8 µH/.test(banner), `Design: L 45.8 µH is a what-if: "${banner}"`);
await canvasTab();
const marked = await until(() => app.evaluate(`document.querySelector('.react-flow__node[data-id="board"] [data-value="inductance_H"][data-what-if="yes"]')?.textContent ?? ''`), v => !!v);
check(/45\.8 µH ≠ 33 µH/.test(marked), `  the Twist on the canvas marks it: "${marked}"`);
await shot('thread2-5-predict.png');

// --- 6. simulate ----------------------------------------------------------------------------------------------------------
await workbench('lab');
const records = path.join(setup, 'ownstudio/records');
const before = new Set(fs.existsSync(records) ? fs.readdirSync(records) : []);
await until(simulate, v => v.enabled, 30000);
await app.evaluate(`document.querySelector('[data-run-target="simulator"]')?.scrollIntoView({ block: 'center' }); true`);
await app.clickOn('[data-run-target="simulator"]');
const started = Date.now();
const result = () => app.evaluate(`(() => { const t = document.querySelector('[data-step-table]'); if (!t) return null;
    return JSON.stringify({ columns: [...t.querySelectorAll('thead th[data-column]')].map(th => th.dataset.column),
        notice: document.querySelector('[data-what-if-notice]')?.textContent.trim() ?? '' }); })()`).then(v => v && JSON.parse(v));
await until(result, v => v && v.columns.includes('simulated'), 600000);
// The prediction is the Control loop sheet run at the record's conditions, once the result is open.
const table = await until(result, v => v && v.columns.length === 2, 90000);
check(JSON.stringify(table?.columns) === '["predicted","simulated"]', `Simulate: the result has ${JSON.stringify(table?.columns)} (${((Date.now() - started) / 1000).toFixed(0)} s)`);
check(/what-if/i.test(table?.notice ?? '') && /45\.8 µH/.test(table?.notice ?? ''), `  it says it used the what-if: ${table?.notice}`);
const added = (fs.existsSync(records) ? fs.readdirSync(records) : []).filter(d => !before.has(d));
const record = added.map(d => path.join(records, d, 'capture-simulator', 'record.json')).find(f => fs.existsSync(f));
const conditions = record ? JSON.parse(fs.readFileSync(record, 'utf8')).conditions ?? {} : {};
check(Number(conditions.v_high_V) === 24 && Math.abs(conditions.inductance_H - 45.8e-6) < 1e-9, `  it ran at the canvas's 24 V and the what-if L (${conditions.v_high_V} V, ${conditions.inductance_H} H)`);
await app.evaluate(`document.querySelector('[data-step-table]')?.scrollIntoView({ block: 'center' }); true`);
await shot('thread2-6-simulated.png');

// --- 7. every refusal -----------------------------------------------------------------------------------------------------
const main1 = read(), control1 = fs.readFileSync(CONTROL, 'utf8');
await workbench('lab');
await canvasTab();
const refused = async (label, from, to, short, sentence) => {
    fs.writeFileSync(MAIN, main1.replace(from, to));
    const r = await until(simulate, v => !v.enabled && v.sentence !== null);
    const said = simulator();
    check(!r.enabled && r.text === `Simulate · ${short}` && sentence.test(r.sentence ?? '') && said === JSON.stringify({ refused: r.sentence }),
        `refused, ${label}: "${r.sentence}"; the simulator says the same`);
    fs.writeFileSync(MAIN, main1);
    check((await until(simulate, v => v.enabled)).enabled, '  put back, Simulate is ready');
};
const task = main1.match(/task\.createCritical\(loop_critical_task, ([^)]+)\);/);
await refused('boost', 'shield.power.initBuck(ALL);', 'shield.power.initBoost(ALL);', 'boost is not simulated yet', /^main\.cpp:\d+ sets boost: not simulated yet\./);
await refused('current mode', 'shield.power.initBuck(ALL);', 'shield.power.initBuck(ALL, CURRENT_MODE);', 'current mode is not simulated yet', /^main\.cpp:\d+ sets current mode: not simulated yet\./);
await refused('a calculated period', task[0], `task.createCritical(loop_critical_task, 2 * ${task[1]});`, 'the control period is calculated', /calculates the control period .*write it as a number to simulate\.$/);
await refused('LEG1 only, a load on LOW2', 'shield.power.initBuck(ALL);', 'shield.power.initBuck(LEG1);', 'LEG2 is not set up', /^The load on LOW2 is on LEG2, which setup_routine\(\) does not set up in buck/);
const at = control1.split('\n').findIndex(t => t.trim().startsWith('return '));
fs.writeFileSync(CONTROL, control1.split('\n').map((t, i) => i === at ? t.replace('return ', 'retrun ') : t).join('\n'));
l = await until(lists, v => v.simulation.red.includes('control'), 30000);
check(l.simulation.red.join() === 'control' && new RegExp(`control\\.cpp:${at + 1}`).test(l.simulation.lines.control), `refused, control.cpp broken: ${l.simulation.lines.control}`);
fs.writeFileSync(CONTROL, control1);
check((await until(lists, v => v.simulation.red.length === 0, 30000)).simulation.red.length === 0, '  put back, all green');
await inside('driver');
await until(settings, x => x.Frequency);
await typeIn(`${INSPECTOR} [data-field-label="Frequency"] input`, '10k');
s = await until(settings, x => /below/.test(x._notes ?? ''));
check(/10 kHz is below the \d+ kHz the board's timer can make/.test(s._notes ?? '') && read() === main1, 'refused, a frequency below the board\'s: the file untouched');
await key('Escape');
await typeIn(`${INSPECTOR} [data-field-label="Dead time"] input`, 'fast');
s = await until(settings, x => /not a dead time/.test(x._notes ?? ''));
check(/"fast" is not a dead time/.test(s._notes ?? '') && read() === main1, 'refused, a word for a value: the file untouched');
await key('Escape');
const half = main1.replace('shield.power.setDeadTime(ALL, 150, 150);', 'shield.power.setDeadTime(ALL, 150, 150);\n    shield.power.setPhaseShift(LEG2, ');
fs.writeFileSync(MAIN, half);
await sleep(1500);
await typeIn(`${INSPECTOR} [data-field-label="Dead time"] input`, '120');
// W11 (ADR 0037): a main.cpp that does not read is refused with the line of the statement holding the error.
s = await until(settings, x => /Not written/.test(x._notes ?? ''));
check(/Not written: main\.cpp has an error at line \d+\. Fix it, save, and try again\./.test(s._notes ?? '') && read() === half, 'refused, a half-written setup_routine(): the file untouched');
await key('Escape');
fs.writeFileSync(MAIN, main1);
await outside();
await click(`${CANVAS} .react-flow__node[data-id="dc-source"] .ownstudio-node-head`);
await key('Delete');
w = await until(wiring, v => !!v.reason);
check(w.reason === 'No wiring diagram yet: wire a DC source to HIGH.', `refused, no source: "${w.reason}"`);
await click(`${CANVAS} .react-flow__pane`);
await key('z', 2);
w = await until(wiring, v => v.texts.includes('Supply 24 V · limit 1 A'), 30000);
check(w.texts.includes('Supply 24 V · limit 1 A'), '  Ctrl+Z: the source is back, and the diagram');
await shot('thread2-7-refusals.png');

// --- 8. lanes -------------------------------------------------------------------------------------------------------------
await until(() => git('status', '--porcelain', '--', 'src', 'ownstudio/setup.yaml'), v => v === '', 20000);
const left = git('branch', '--show-current');
let st = await until(strip, v => v.line === left, 15000);
const lanesBefore = st.lanes.length;
const old = await app.evaluate(`[...document.querySelectorAll('#ownstudio\\\\.timeline [data-current] [data-commit]')].at(-6)?.dataset.commit`);
await click(`#ownstudio\\.timeline [data-current] [data-commit="${old}"]`);
await until(() => app.evaluate(`!!document.querySelector('[data-preview="${old}"] [data-action="restore"], [data-preview] [data-action="restore"]')`), v => v, 20000);
await click('[data-preview] [data-action="restore"]');
check(await until(() => git('rev-parse', 'HEAD'), v => v === old, 20000) === old, `an older dot restored (${old.slice(0, 7)})`);
await workbench('lab');
await canvasTab();
await outside();
await click(`${CANVAS} .react-flow__node[data-id="dc-source"] .ownstudio-node-head`);
await typeIn(`${INSPECTOR} [data-field-label="Voltage"] input`, '20');
const branch = await until(() => git('branch', '--show-current'), v => /-from-/.test(v) && v !== left, 30000);
check(/-from-/.test(branch) && branch !== left, `  edited: a new branch, ${branch}`);
st = await until(strip, v => v.line === branch && v.lanes.includes(left), 20000);
check(st.line === branch && st.lanes.includes(left) && st.lanes.length === lanesBefore + 1, `  the line left is a lane (${st.lanes.join(', ')})`);
await shot('thread2-8-lanes.png');
const tip = git('rev-parse', `refs/heads/${left}`);   // the restore may have kept unsaved work as a dot on it
await click(`.ownstudio-timeline-lane[data-lane="${left}"] .ownstudio-timeline-lane-name`, 'right');
await click('[data-lane-action="switch"]');
st = await until(strip, v => v.line === left, 30000);
check(git('branch', '--show-current') === left && git('rev-parse', 'HEAD') === tip, `switched back to ${left}: at its last dot`);
check(read().includes('setDeadTime(ALL, 150, 150);') && fs.readFileSync(CONTROL, 'utf8') === control1, '  its work is all there: the 150 ns, control.cpp');
const now = new Set(git('rev-list', '--all').split('\n'));
check(commitsBefore.every(c => now.has(c)), `no commit is lost (${commitsBefore.length} before, ${now.size} now)`);

check(!exceptions.length, `no browser exception${exceptions.length ? `: ${exceptions.join(' | ')}` : ''}`);
console.log(failures ? `${failures} failed` : 'all passed');
app.close();
process.exit(failures ? 1 : 0);
