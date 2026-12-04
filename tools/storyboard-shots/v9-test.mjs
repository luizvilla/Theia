// SPDX-License-Identifier: LGPL-2.1-only
// V9 (#77, frame 24): the simulator obeys setup_routine(); what the plant cannot model is refused with one sentence.
// With the real app, on a copy of Luiz's trial (10 Ω on LOW1, 33 Ω on LOW2) with today's two-leg plant:
// 1. As made, the Lab's Simulate is ready, and the simulator takes the period, frequency and dead time main.cpp sets.
// 2. main.cpp edited as a student would (saved in the editor or on disk): boost, current mode, a calculated period,
//    LEG1 only with a load on LOW2. Each time the Lab greys Simulate, names the cause on the button, and gives the
//    sentence under it; the simulator refuses with the same sentence.
// 3. A period of 200 µs and 100 kHz: Simulate is ready again, and the simulator runs at those.
//   tools/storyboard-shots/run.sh <port> <setup> v9-test.mjs <setup> [shots dir]
// Never switches power on.
import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { connect, sleep, waitForWindow } from './cdp.mjs';

const [port, setup, shots = '/data/ownstudio/build/slice2/shots'] = process.argv.slice(2);
fs.mkdirSync(shots, { recursive: true });
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..');
const app = await connect(port);
const exceptions = [];
await app.send('Runtime.enable');
app.on('Runtime.exceptionThrown', e => exceptions.push(e.exceptionDetails?.exception?.description ?? e.exceptionDetails?.text));
await waitForWindow(app);
await sleep(5000);
await app.send('Page.bringToFront');
let failures = 0;
const check = (ok, line) => { if (!ok) { failures++; } console.log(`${ok ? 'ok  ' : 'FAIL'} ${line}`); return ok; };
const until = async (read, ok, ms = 10000) => { let v; for (const end = Date.now() + ms; Date.now() < end; await sleep(250)) { v = await read(); if (ok(v)) { break; } } return v; };
const shot = async name => {
    await app.evaluate(`document.querySelector('[data-simulate-refused]')?.scrollIntoView({ block: 'center' }) ?? document.querySelector('[data-run-target="simulator"]')?.scrollIntoView({ block: 'center' }); true`);
    await sleep(400); fs.writeFileSync(path.join(shots, name), await app.screenshot()); };
const MAIN = path.join(setup, 'src/main.cpp');
const original = fs.readFileSync(MAIN, 'utf8');
// The control task's call as the setup has it (a number in Luiz's trial, a named constant in the example).
const TASK = original.match(/task\.createCritical\(loop_critical_task, ([^)]+)\);/);
const TASK_LINE = original.slice(0, TASK.index).split('\n').length;
const python = (script, ...args) => {
    try {
        return execFileSync(process.env.OWNSTUDIO_PYTHON || 'python3', ['-c', script, setup, ...args],
            { encoding: 'utf8', env: { ...process.env, PYTHONPATH: path.join(ROOT, 'app/python') } }).trim().split('\n').pop();
    } catch (e) {
        return `error: ${String(e.stderr ?? e).trim().split('\n').pop()}`;
    }
};
/** The simulator on the setup as it is on disk: its refusal, or the period, frequency and LEG1 dead time it runs at. */
const simulator = () => python('import json,sys\nfrom ownstudio_lab.simulation import Harness, SimulationError\n'
    + 'try:\n    h = Harness(sys.argv[1])\nexcept SimulationError as e:\n    print(json.dumps({"refused": str(e)}, separators=(",", ":"))); sys.exit()\n'
    + 'h.update("Converter", {"wVoltageRef_V": 12.0, "Mode": 1}); h.advance(0.0003)\n'
    + 'print(json.dumps({"period_us": round(h.q["control_period_s"] * 1e6, 3), "khz": h.q["switching_freq_Hz"] / 1e3,'
    + ' "dead_ns": [round(v * 1e9) for v in h.settings.dead_time_s["LEG1"]]}, separators=(",", ":"))); h.close()');
/** The Lab's Simulate button: its text, whether it is enabled, and the sentence under it. */
const lab = () => app.evaluate(`(() => { const b = document.querySelector('[data-run-target="simulator"]');
    const s = document.querySelector('[data-simulate-refused]');
    return JSON.stringify({ text: b?.textContent.trim() ?? null, enabled: !!b && !b.disabled, sentence: s?.textContent ?? null }); })()`).then(JSON.parse);
const edit = (from, to) => {
    const text = fs.readFileSync(MAIN, 'utf8');
    if (!text.includes(from)) { throw new Error(`main.cpp has no "${from}"`); }
    fs.writeFileSync(MAIN, text.replace(from, to));
};

// --- 1. as made -------------------------------------------------------------------------------------------------------
await app.clickOn('[id="shell-tab-ownstudio.left.lab"]');
await sleep(1500);
await app.evaluate(`document.querySelector('#theia-bottom-content-panel [id="shell-tab-ownstudio.canvas"]')?.click(); true`);
let l = await until(lab, v => v.text !== null, 30000);
check(l.enabled && l.text === 'Simulate' && l.sentence === null, `as made, Simulate is ready (${JSON.stringify(l)})`);
let s = simulator();
check(s === '{"period_us":100.0,"khz":200.0,"dead_ns":[100,100]}', `  the simulator runs at main.cpp's 100 µs and the board's 200 kHz, 100 ns (${s})`);

// --- 2. refused, each with its sentence ---------------------------------------------------------------------------------
const refused = async (label, from, to, short, sentence, name) => {
    edit(from, to);
    const r = await until(lab, v => !v.enabled && v.sentence !== null);
    const sim = simulator();
    check(!r.enabled && r.text === `Simulate · ${short}`, `${label}: the Lab greys Simulate, "${r.text}"`);
    check(sentence.test(r.sentence ?? ''), `  and says why: ${r.sentence}`);
    check(sim === JSON.stringify({ refused: r.sentence }), `  the simulator refuses with the same sentence (${sim})`);
    if (name) { await shot(name); }
    edit(to, from);
    check((await until(lab, v => v.enabled)).enabled, '  put back, Simulate is ready again');
};
await refused('boost (frame 24)', 'shield.power.initBuck(ALL);', 'shield.power.initBoost(ALL);', 'boost is not simulated yet',
    /^main\.cpp:115 sets boost: not simulated yet\. Buck, one leg or both, is\.$/, 'v9-boost.png');
await refused('current mode', 'shield.power.initBuck(ALL);', 'shield.power.initBuck(ALL, CURRENT_MODE);', 'current mode is not simulated yet',
    /^main\.cpp:115 sets current mode: not simulated yet\./);
await refused('a calculated period', TASK[0], `task.createCritical(loop_critical_task, 2 * ${TASK[1]});`, 'the control period is calculated',
    new RegExp(`^main\\.cpp:${TASK_LINE} calculates the control period \\(2 \\* ${TASK[1]}\\): not simulated yet; write it as a number to simulate\\.$`));
await refused('LEG1 only, with the 33 Ω on LOW2', 'shield.power.initBuck(ALL);', 'shield.power.initBuck(LEG1);', 'LEG2 is not set up',
    /^The load on LOW2 is on LEG2, which setup_routine\(\) does not set up in buck: set it up in the Driver, or move the load\.$/, 'v9-leg2.png');

// --- 3. simulated at what main.cpp sets ---------------------------------------------------------------------------------
edit(TASK[0], 'task.createCritical(loop_critical_task, 200);');
edit('shield.power.initBuck(ALL);', 'shield.power.initBuck(ALL);\n    shield.power.setFrequency(100000);\n    shield.power.setDeadTime(ALL, 300, 200);');
l = await until(lab, v => v.enabled);
check(l.enabled && l.sentence === null, `200 µs, 100 kHz, 300/200 ns: Simulate is ready (${JSON.stringify(l)})`);
s = simulator();
check(s === '{"period_us":200.0,"khz":100.0,"dead_ns":[300,200]}', `  the simulator runs at them (${s})`);
await shot('v9-ready.png');
fs.writeFileSync(MAIN, original);

check(!exceptions.length, `no browser exception${exceptions.length ? `: ${exceptions.join(' | ')}` : ''}`);
console.log(failures ? `${failures} failed` : 'all passed');
app.close();
process.exit(failures ? 1 : 0);
