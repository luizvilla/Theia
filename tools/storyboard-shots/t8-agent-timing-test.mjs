// SPDX-License-Identifier: LGPL-2.1-only
// T8 (#38, frame T-9): the agent runs the Timing check, and reads verdicts, not cycles.
//
// K3's way (no agent account): the agent's command, ownstudio-timing, is run from a shell in the setup while the window is open.
// 1 The recipe: the Twist's AGENTS.md (copied into every new setup) names ownstudio-timing; the ownstudio skill has the recipe.
// 2 ownstudio-timing on the observer in double: the window shows the check's dialog as for the person; the command prints
//   "✕ over budget", the criteria's lines (.b-RUN ✕), the slowest section, the report (which leads with the figure); a timing dot.
// 3 double → float, ownstudio-timing again: "✓ fits" and the step of each state, equal to the difference of the two records.
// The board is never powered: the TIMING image inhibits PWM, and the user's firmware is back at the end.
//
// Usage: OWNSTUDIO_STORYBOARD_BOARD=1 run.sh <port> <setup copy> tools/storyboard-shots/t8-agent-timing-test.mjs <setup copy> <output folder>
import fs from 'node:fs';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { connect, waitForWindow, sleep } from './cdp.mjs';

const [port, setup, shots = '/tmp/t8'] = process.argv.slice(2);
if (!process.env.OWNSTUDIO_STORYBOARD_BOARD) { console.log('FAIL OWNSTUDIO_STORYBOARD_BOARD must be set: the fake Twist only'); process.exit(2); }
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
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
const shot = async name => { await sleep(300); fs.writeFileSync(path.join(shots, name), await app.screenshot()); };
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('GIT_')));
const git = (...args) => execFileSync('git', ['-C', setup, ...args], { encoding: 'utf8', env }).trim();
const python = process.env.OWNSTUDIO_PYTHON || 'python3';
/** The agent's command, as its shell runs it in the setup (ownstudio-timing is `python -m ownstudio_lab.agent_tools timing`). */
const ownstudioTiming = () => new Promise(resolve => {
    const child = spawn(python, ['-m', 'ownstudio_lab.agent_tools', 'timing'], { cwd: setup, env });
    let out = '', err = '';
    child.stdout.on('data', d => { out += d; });
    child.stderr.on('data', d => { err += d; });
    child.on('exit', code => resolve({ code, out, err }));
});
const records = () => {
    const base = path.join(setup, 'ownstudio', 'reports', 'timing');
    return fs.existsSync(base) ? fs.readdirSync(base).sort().map(d => JSON.parse(fs.readFileSync(path.join(base, d, 'timing.json'), 'utf8'))) : [];
};
const mean = segs => segs.reduce((a, s) => a + s.mean_us, 0);

// 1. The recipe.
const agents = fs.readFileSync(path.join(ROOT, 'boards', 'twist', 'AGENTS.md'), 'utf8');
const skill = fs.readFileSync(path.join(ROOT, 'boards', 'twist', 'skills', 'ownstudio', 'SKILL.md'), 'utf8');
check(/ownstudio-timing/.test(agents) && /no power needed/.test(agents) && /recipe is in the `ownstudio` skill/.test(agents),
    'AGENTS.md names ownstudio-timing and points to its recipe');
check(/## Timing check/.test(skill) && /no\s+power is needed/.test(skill) && /\.b-<STATE>/.test(skill) && /Change one thing at a time/.test(skill)
    && /quote them as printed/.test(skill), 'the ownstudio skill carries the recipe: run, read the verdicts, one change, rerun, quote');
check(/`ownstudio-timing`/.test(skill), 'the ownstudio skill lists ownstudio-timing');

// 2. In double.
const main = path.join(setup, 'src', 'main.cpp');
const original = fs.readFileSync(main, 'utf8');
const observer = type => `void loop_critical_task()\n{\n    {   OWN_TIMING("observer");\n        ${type} x_hat[4] = {0};\n        x_hat[0] += 1.0;\n        x_hat[1] += x_hat[0];\n        x_hat[2] += x_hat[1];\n        x_hat[3] += x_hat[2];\n        x_hat[0] *= x_hat[3];\n    }\n`;
fs.writeFileSync(main, original.replace('void loop_critical_task()\n{\n', observer('double')));
await app.evaluate(`document.querySelectorAll('.theia-notification-list-item .codicon-close').forEach(b => b.click()); true`);
const dotsBefore = git('log', '--format=%(trailers:key=OwnStudio-Event,valueonly)').split('\n').filter(e => e === 'timing').length;
let running = ownstudioTiming();
const dialog = await waitFor(`!!document.querySelector('.ownstudio-timing-dialog [data-timing-stepline]')`, 15000);
check(!!dialog, 'the window shows the check\'s steps, as for the person');
await shot('t8-01-agent-runs.png');
let r = await running;
console.log(r.out.split('\n').map(l => `     | ${l}`).join('\n'));
let lines = r.out.split('\n');
check(r.code === 0, `ownstudio-timing exits 0 (${r.code} ${r.err.trim()})`);
check(/^✕ over budget: RUN: worst tick \d+\.\d µs, \d+\.\d µs over the 80 µs budget\.?$/.test(lines[0]), `it leads with the verdict (${lines[0]})`);
check(lines.some(l => /^\.b-RUN ✕ worst tick \d+\.\d µs > 80 µs budget/.test(l)) && lines.some(l => /^\.a ✓/.test(l)), 'the criteria\'s lines, with ✓ and ✕');
check(lines.some(l => /^Slowest sections: observer \d+\.\d µs \(RUN\)/.test(l)), 'the slowest section named');
const report = (lines.find(l => l.startsWith('Report: ')) ?? '').slice(8);
const page = report && fs.existsSync(path.join(setup, report)) ? fs.readFileSync(path.join(setup, report), 'utf8') : '';
check(!!page && page.indexOf('<svg') < page.indexOf('<details>') && page.indexOf('<svg') > 0, `the report, which leads with the figure (${report})`);
check(!lines.some(l => /cycles?\b/i.test(l)), 'no cycle counts');
const dots1 = git('log', '--format=%(trailers:key=OwnStudio-Event,valueonly)').split('\n').filter(e => e === 'timing').length;
check(dots1 === dotsBefore + 1, 'the run is a timing dot like the person\'s');

// 3. In float: the step.
fs.writeFileSync(main, original.replace('void loop_critical_task()\n{\n', observer('float')));
await sleep(800);
r = await ownstudioTiming();
console.log(r.out.split('\n').map(l => `     | ${l}`).join('\n'));
lines = r.out.split('\n');
check(r.code === 0 && /^✓ fits: /.test(lines[0]), `after the change: ${lines[0]}`);
const [older, newer] = records().slice(-2);
for (const state of newer?.states ?? []) {
    const step = mean(newer.segments[state]) - mean(older.segments[state]);
    const line = lines.find(l => l.startsWith(`  ${state}: mean `)) ?? '';
    check(line === `  ${state}: mean ${mean(newer.segments[state]).toFixed(1)} µs, ${step < 0 ? '−' : '+'}${Math.abs(step).toFixed(1)} µs (was ${mean(older.segments[state]).toFixed(1)})`,
        `the step of ${state} equals the difference of the records (${line.trim()})`);
}
check(!lines.some(l => /cycles?\b/i.test(l)), 'no cycle counts here either');
check(lines.some(l => /^Step from the run at \d{4}-\d\d-\d\d \d\d:\d\d \(✕\):$/.test(l)), 'it says which run it compares with');
const board = JSON.parse(fs.readFileSync(path.join(setup, '.pio', 'ownstudio', 'storyboard-board.json'), 'utf8'));
check(board.timing === false, 'the user\'s firmware is back on the (fake) board; nothing was powered');
await waitFor(`!!document.querySelector('[id="ownstudio.timing"] [data-timing-compared]:not([data-timing-compared=""])')`, 10000);
await shot('t8-02-after.png');

fs.writeFileSync(main, original);
check(exceptions.length === 0, `no browser exception (${exceptions.slice(0, 2).join(' | ')})`);
console.log(failures ? `${failures} failed` : 'all passed');
process.exit(failures ? 1 : 0);
