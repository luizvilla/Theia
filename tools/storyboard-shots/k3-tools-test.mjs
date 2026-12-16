// SPDX-License-Identifier: LGPL-2.1-only
// K3 (#135, Q363, Q366, frame 73): OwnStudio's tools, run as an agent runs them: shell commands in the setup folder,
// from the folder OwnStudio puts on the agents' PATH (OWNSTUDIO_HOME/.agents/bin). No agent and no account: the test
// is the agent. Never powers on: flash and run must be refused, since no AI takeover is active.
// 1. ownstudio-point --names lists the panels, the Run buttons, the checklist lines and the canvas's blocks.
// 2. Point at Firmware: the Lab shows, a yellow outline on the line, the sentence beside it; gone at the next click.
// 3. Point at the second resistor; a name that is not in the window answers with the names that are.
// 4. ownstudio-flash and ownstudio-run: refused, "ask the person to press Run"; nothing flashed, no run.
// 5. ownstudio-build: the Build button's build in the window, one build dot; ownstudio-record prints the newest record.
//
// Usage: run.sh <port> <setup> tools/storyboard-shots/k3-tools-test.mjs <setup> <shots>
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { connect, waitForWindow, sleep } from './cdp.mjs';

const [port, setup, shots = '/tmp/k3'] = process.argv.slice(2);
const bin = path.join(process.env.OWNSTUDIO_HOME ?? '', '.agents', 'bin');
fs.mkdirSync(shots, { recursive: true });
const app = await connect(port);
const exceptions = [];
await app.send('Runtime.enable');
app.on('Runtime.exceptionThrown', e => exceptions.push(e.exceptionDetails?.exception?.description ?? e.exceptionDetails?.text));
await waitForWindow(app);
await sleep(3000);
await app.send('Page.bringToFront');
let failures = 0;
const check = (ok, line) => { if (!ok) { failures++; } console.log(`${ok ? 'ok  ' : 'FAIL'} ${line}`); return ok; };
const until = async (read, test, timeout = 20000) => {
    let last;
    for (const end = Date.now() + timeout; Date.now() < end; await sleep(200)) {
        last = await read();
        if (test(last)) { return last; }
    }
    return last;
};
const shot = async name => { await sleep(400); fs.writeFileSync(path.join(shots, name), await app.screenshot()); };
const git = (...args) => execFileSync('git', ['-C', setup, ...args], { encoding: 'utf8' });
/** A tool as an agent runs it: by name on PATH, in a subfolder of the setup; without the app's own environment. */
const tool = (name, ...args) => {
    const env = { PATH: `${bin}${path.delimiter}${process.env.PATH}`, HOME: process.env.HOME };
    const out = spawnSync(`ownstudio-${name}`, args, { cwd: path.join(setup, 'src'), env, encoding: 'utf8', timeout: 600000 });
    return { code: out.status, out: (out.stdout ?? '').trim(), err: (out.stderr ?? '').trim() };
};
/** The outline and bubble on screen, and the box of what they should cover. */
const pointer = selector => app.evaluate(`JSON.stringify((() => {
    const o = document.querySelector('[data-pointer="outline"]'), b = document.querySelector('[data-pointer="bubble"]');
    const t = document.querySelector(${JSON.stringify(selector)});
    const box = e => { if (!e) return null; const r = e.getBoundingClientRect(); return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) }; };
    return { outline: box(o), bubble: box(b), text: b?.textContent ?? '', small: b?.querySelector('small')?.textContent ?? '', target: box(t) };
})())`).then(JSON.parse);
const covers = p => p.outline && p.target && Math.abs(p.outline.x + 3 - p.target.x) <= 2 && Math.abs(p.outline.y + 3 - p.target.y) <= 2
    && Math.abs(p.outline.w - 6 - p.target.w) <= 2;

check(fs.existsSync(path.join(bin, 'ownstudio-point')), `OwnStudio wrote the tools on the agents' PATH (${bin})`);

// 1. The names.
const names = tool('point', '--names');
const list = names.out.split('\n');
check(names.code === 0 && ['Lab', 'AI', 'Timeline', 'Run on the board', 'Run on the simulator', 'Firmware', 'DC source'].every(n => list.includes(n)),
    `--names lists the panels, Run, the lines, the blocks (${list.join(', ')})`);

// 2. Point at Firmware, from the Code workbench: the Lab shows first.
await app.evaluate(`document.querySelector('[data-workbench="code"], #ownstudio-workbench-code')?.click(); true`);
await sleep(500);
const firmware = tool('point', 'Firmware', 'Firmware: the board runs another build.', 'Board › Build and flash makes it match.');
check(firmware.code === 0 && /^Pointed at Firmware/.test(firmware.out), `the tool answers (${firmware.out || firmware.err})`);
let p = await until(() => pointer('[data-lab-list="experiment"] [data-check="firmware"]'), x => covers(x));
check(covers(p), `the outline is on the Firmware line (${JSON.stringify(p)})`);
check(p.text.startsWith('Firmware: the board runs another build.') && p.small === 'Board › Build and flash makes it match.', 'the sentence and its second line');
check(p.bubble && p.outline && p.bubble.x >= p.outline.x + p.outline.w, 'the bubble is beside it, on the right');
await shot('k3-01-firmware.png');
await app.click(700, 300);
p = await until(() => pointer('body'), x => !x.outline && !x.bubble);
check(!p.outline && !p.bubble, 'gone at the next click');

// 3. A canvas block; a name that is not there.
const second = tool('point', 'Resistor 2', 'This one is the load on LOW2.');
p = await until(() => pointer('#ownstudio\\.canvas .react-flow__node:nth-child(1)'), x => !!x.outline);
const nodes = await app.evaluate(`JSON.stringify([...document.querySelectorAll('#ownstudio\\\\.canvas .react-flow__node')].filter(n => n.querySelector('.ownstudio-node-head')?.textContent.trim() === 'Resistor').map(n => { const r = n.getBoundingClientRect(); return { x: Math.round(r.x), y: Math.round(r.y) }; }))`).then(JSON.parse);
check(second.code === 0 && nodes.length >= 2 && p.outline && Math.abs(p.outline.x + 3 - nodes[1].x) <= 2 && Math.abs(p.outline.y + 3 - nodes[1].y) <= 2,
    `Resistor 2 is the second resistor (${JSON.stringify({ outline: p.outline, nodes })})`);
await shot('k3-02-block.png');
await app.click(700, 300);
const unknown = tool('point', 'the power switch', 'Here.');
check(unknown.code === 1 && /^No "the power switch" in the window\. Names: Design, Code, Lab/.test(unknown.err), `an unknown name answers with the names (${unknown.err.slice(0, 80)}…)`);
check(!await app.evaluate(`!!document.querySelector('[data-pointer]')`), 'and draws nothing');

// 4. Flash and run, outside a takeover.
const head = git('rev-parse', 'HEAD').trim();
for (const name of ['flash', 'run']) {
    const r = tool(name);
    check(r.code === 4 && /^Not now/.test(r.err) && /Ask the person to press Run/.test(r.err), `ownstudio-${name} is refused (${r.code}: ${r.err.slice(0, 60)}…)`);
}
check(git('rev-parse', 'HEAD').trim() === head, 'no flash or run dot');
check(!await app.evaluate(`!!document.querySelector('.ownstudio-run-busy')`), 'no run started');

// 5. Build, then the last record.
const built = tool('build');
check(built.code === 0 && /^Build \S+ finished in \d+ s: one build dot on the timeline\.$/.test(built.out), `ownstudio-build builds in the window (${built.out || built.err})`);
check(git('rev-list', '--count', `${head}..HEAD`).trim() === '1' && /^Build /.test(git('log', '-1', '--format=%s')), `one build dot (${git('log', '-1', '--format=%s').trim()})`);
await shot('k3-03-built.png');
const record = tool('record');
const hasRecords = fs.existsSync(path.join(setup, 'ownstudio/records')) && fs.readdirSync(path.join(setup, 'ownstudio/records')).length > 0;
check(hasRecords ? record.code === 0 && /^ownstudio\/records\/\S+ \((board|simulator), /.test(record.out) : /No run record yet/.test(record.err),
    `ownstudio-record (${(record.out || record.err).split('\n')[0]})`);
check(!fs.existsSync(path.join(setup, 'ownstudio/.requests')) || fs.readdirSync(path.join(setup, 'ownstudio/.requests')).length === 0, 'no request left behind');
check(git('status', '--porcelain').trim() === '', 'the setup is clean (requests are ignored by git)');

check(exceptions.length === 0, `no uncaught exceptions${exceptions.length ? ': ' + exceptions.join(' | ') : ''}`);
console.log(failures ? `${failures} failed` : 'all passed');
app.close();
process.exit(failures ? 1 : 0);
