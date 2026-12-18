// SPDX-License-Identifier: LGPL-2.1-only
// K5 (#137, Q359–Q362, Q370–Q371, frames 69–72): the AI takeover, end to end, with the stand-in agent (Q374) and the
// fake Twist. Never powers on a real board: the fake Twist only, the fake build and the fake flash of run.sh.
// 1. The setting on and a test sequence: AI takeover in the Lab, apart from Run, in amber.
// 2. Pressed: the AI tab asks two questions, each with its recommended answer first; nothing runs (frame 69).
// 3. The dialog names the sequence, the objective, 30 minutes, what the agent may do, the bench sentence (frame 70).
// 4. Start: the status bar in amber with the countdown and Stop; Run reads "AI running: run N" (frame 71);
//    each build, flash and run of the agent is a dot with the AI mark and its reason.
// 5. The agent ends it: a milestone with the runs, builds and minutes (frame 72); flash and run refused afterwards.
// 6. A second takeover, stopped by the person with Stop: the milestone says so.
// 7. A third, revoked by a change to the bench (the load's resistance, in setup.yaml): the milestone says so.
//
// Usage: node k5-takeover-test.mjs prepare <setup copy>          (before the app starts)
//        OWNSTUDIO_STORYBOARD_BOARD=1 OWNSTUDIO_STORYBOARD_AGENT=1 \
//          run.sh <port> <setup copy> tools/storyboard-shots/k5-takeover-test.mjs <setup copy> <shots>
import { createRequire } from 'module';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { connect, waitForWindow, sleep } from './cdp.mjs';

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const yaml = require(path.join(root, 'app/node_modules/js-yaml'));
const SEQUENCE = 'ownstudio/procedures/step-response.blockly';

if (process.argv[2] === 'prepare') {
    const setup = process.argv[3];
    const file = path.join(setup, 'ownstudio/setup.yaml');
    const data = yaml.load(fs.readFileSync(file, 'utf8'));
    data.canvas = {
        nodes: [{ id: 'source', part: 'dc-source', x: 40, y: 60, values: { voltage: 30, limit: 1 } },
            { id: 'board', part: 'twist', x: 300, y: 40 }, { id: 'resistor', part: 'resistor', x: 640, y: 60, values: { ohm: 33 } }],
        wires: [{ from: { node: 'source', port: 'out' }, to: { node: 'board', port: 'HIGH' } },
            { from: { node: 'resistor', port: 'in' }, to: { node: 'board', port: 'LOW1' } }],
        probes: data.canvas?.probes ?? [],
    };
    fs.writeFileSync(file, yaml.dump(data, { noRefs: true }));
    const lib = path.join(root, 'app/packages/ownstudio-core/lib/common');
    const { block } = await import(path.join(lib, 'sequence-steps.js'));
    const { toWorkspaceState } = await import(path.join(lib, 'sequence.js'));
    const sequence = block('seq', { record: 'step-response', title: 'Step response' }, [
        block('set', { name: 'reference', value: '12 V' }),
        block('power', {}, [block('wait', { time: '200 ms' }), block('check', { signal: 'V_LOW1', value: '12 V', tolerance: '5 %' })]),
    ]);
    fs.mkdirSync(path.join(setup, 'ownstudio/procedures'), { recursive: true });
    fs.writeFileSync(path.join(setup, SEQUENCE), JSON.stringify(toWorkspaceState(sequence), undefined, 1) + '\n');
    // The setting, as the person turns it on in Settings (ADR 0031: off by default): the setup's own settings here.
    fs.mkdirSync(path.join(setup, '.theia'), { recursive: true });
    fs.writeFileSync(path.join(setup, '.theia/settings.json'), JSON.stringify({ 'ownstudio.aiTakeover.enabled': true }, undefined, 1) + '\n');
    execFileSync('git', ['-C', setup, 'add', '-A']);
    execFileSync('git', ['-C', setup, '-c', 'user.name=test', '-c', 'user.email=test@example.invalid', 'commit', '-qm', 'test: a step response sequence, AI takeover on']);
    process.exit(0);
}

const [port, setup, shots = '/tmp/k5'] = process.argv.slice(2);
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
const until = async (read, test, timeout = 30000) => {
    let last;
    for (const end = Date.now() + timeout; Date.now() < end; await sleep(250)) {
        last = await read();
        if (test(last)) { return last; }
    }
    return last;
};
const shot = async name => { await sleep(400); fs.writeFileSync(path.join(shots, name), await app.screenshot()); };
const git = (...args) => execFileSync('git', ['-C', setup, ...args], { encoding: 'utf8' });
const tool = (name, ...args) => {
    const env = { PATH: `${bin}${path.delimiter}${process.env.PATH}`, HOME: process.env.HOME };
    const out = spawnSync(`ownstudio-${name}`, args, { cwd: path.join(setup, 'src'), env, encoding: 'utf8', timeout: 120000 });
    return { code: out.status, out: (out.stdout ?? '').trim(), err: (out.stderr ?? '').trim() };
};
const state = () => app.evaluate(`JSON.stringify((() => {
    const q = s => document.querySelector(s);
    const text = e => e?.textContent?.replace(/\\s+/g, ' ').trim() ?? '';
    const chat = q('#chat-view-widget');
    const dialog = q('.dialogOverlay .dialogBlock, .p-Widget.dialogOverlay, .dialogOverlay');
    return {
        button: !!q('[data-takeover-start]'), buttonDisabled: !!q('[data-takeover-start]')?.disabled,
        run: text(q('[data-run-list="experiment"]')), runTakeover: q('[data-takeover-run]')?.dataset.takeoverRun ?? null,
        status: text(q('.ownstudio-takeover-status')), stop: !!q('.ownstudio-takeover-stop'),
        chat: text(chat), dialog: dialog && dialog.offsetParent !== null ? text(dialog) : '',
        bench: text(q('.ownstudio-takeover-bench')),
        rows: [...document.querySelectorAll('[data-takeover-row]')].map(e => [e.dataset.takeoverRow, text(e)]),
        aiDots: [...document.querySelectorAll('.ownstudio-timeline-dot.ownstudio-timeline-ai')].map(e => e.dataset.ai),
    };
})())`).then(JSON.parse);
const scrollChat = () => app.evaluate(`(() => { for (const e of document.querySelectorAll('#chat-view-widget *')) { if (e.scrollHeight > e.clientHeight + 4) e.scrollTop = e.scrollHeight; } return true; })()`);
/** Clicks the first visible button or option whose text starts with `label` in `scope`. */
const press = (scope, label) => app.evaluate(`(() => {
    const all = [...document.querySelectorAll(${JSON.stringify(scope)} + ' button, ' + ${JSON.stringify(scope)} + ' [role="button"], ' + ${JSON.stringify(scope)} + ' .theia-button')];
    const b = all.filter(e => e.offsetParent !== null && !e.disabled && e.textContent.trim().startsWith(${JSON.stringify(label)})).pop();
    if (!b) return false;
    b.scrollIntoView({ block: 'nearest' }); b.click(); return true;
})()`);
const trailers = () => git('log', '--format=%(trailers:key=OwnStudio-AI,valueonly)%x1f%s%x1e', '-n', '40').split('\x1e').map(e => e.trim()).filter(Boolean)
    .map(e => { const [ai, subject] = e.split('\x1f'); return { ai: ai.trim(), subject: subject?.trim() }; });

// the chat keeps earlier takeovers' questions: wait for a new one, and for its buttons, before pressing
const count = (text, pattern) => (text.match(pattern) ?? []).length;
let asked = 0;
const buttonsFor = label => () => app.evaluate(`[...document.querySelectorAll('#chat-view-widget button, #chat-view-widget [role="button"], #chat-view-widget .theia-button')]
    .filter(e => e.offsetParent !== null && !e.disabled && e.textContent.trim().startsWith(${JSON.stringify(label)})).length`);
/** Press AI takeover, answer both questions with the recommended answers, wait for the dialog. */
const handOver = async () => {
    await app.evaluate(`document.querySelector('[data-workbench="lab"], #ownstudio-workbench-lab')?.click(); true`);
    await sleep(500);
    asked = count((await state()).chat, /Q1 of 2/g);
    check(await app.evaluate(`(() => { const b = document.querySelector('[data-takeover-start]'); if (!b || b.disabled) return false; b.scrollIntoView({ block: 'nearest' }); b.click(); return true; })()`), 'AI takeover pressed');
    let s = await until(async () => { await scrollChat(); return state(); }, x => count(x.chat, /Q1 of 2/g) > asked);
    check(/Before I take over, two questions/.test(s.chat) && /Q1 of 2 · overshoot/.test(s.chat) && /5 % at most \(recommended\)/.test(s.chat),
        'the agent asks first, its recommended answer first (frame 69)');
    return s;
};
const answer = async () => {
    const q2 = count((await state()).chat, /Q2 of 2/g);
    await until(buttonsFor('5 % at most'), n => n > 0, 15000);
    check(await press('#chat-view-widget', '5 % at most'), 'Q1 answered with the recommended answer');
    let s = await until(async () => { await scrollChat(); return state(); }, x => count(x.chat, /Q2 of 2/g) > q2);
    await until(buttonsFor('2 ms'), n => n > 0, 15000);
    check(await press('#chat-view-widget', '2 ms'), 'Q2 answered');
    s = await until(state, x => /Hand the board to Stand-in agent\?/.test(x.dialog), 20000);
    return s;
};
const ended = async pattern => until(() => Promise.resolve(git('log', '-1', '--format=%s').trim()), subject => pattern.test(subject), 300000);

// 1. The button, with the setting and a sequence.
await app.evaluate(`document.querySelector('[data-workbench="lab"], #ownstudio-workbench-lab')?.click(); true`);
let s = await until(state, x => x.button, 20000);
check(s.button && /Run on the board/.test(s.run), `AI takeover in the Lab, apart from Run (${s.run})`);
await shot('k5-00-button.png');

// 2. Takeover grilling.
const before = git('rev-parse', 'HEAD').trim();
s = await handOver();
check(git('rev-parse', 'HEAD').trim() === before && !s.status, 'nothing ran and no takeover yet: no token before Start');
const early = tool('run');
check(early.code === 4 && /^Not now/.test(early.err), `ownstudio-run before Start is refused (${early.err.slice(0, 50)}…)`);
await shot('k5-01-questions.png');

// 3. The dialog.
s = await answer();
const rows = Object.fromEntries(s.rows);
check(rows.sequence === 'Step response' && rows.objective === 'overshoot ≤ 5 %, settling ≤ 2 ms' && rows.for === '30 minutes'
    && rows.may === 'edit the code, build, flash, run', `the dialog's rows (${JSON.stringify(s.rows)})`);
check(/^The power token stops mistakes, not programs\. Your guard is the bench/.test(s.bench) && !await app.evaluate(`!!document.querySelector('.ownstudio-takeover-dialog input')`),
    `the bench sentence, as text, no tick box (frame 70: ${s.bench})`);
await shot('k5-02-dialog.png');

// 4. Start: the takeover runs.
check(await press('.dialogOverlay', 'Start'), 'Start pressed');
s = await until(state, x => /AI takeover · Stand-in agent · \d+:\d\d left/.test(x.status) && x.stop, 15000);
check(/AI takeover · Stand-in agent · (30:00|29:\d\d) left/.test(s.status) && s.stop, `the status bar: who, the countdown, Stop (${s.status})`);
check(!s.button, 'the AI takeover button is gone while it runs');
s = await until(state, x => x.runTakeover !== null && Number(x.runTakeover) >= 1, 240000);
check(/AI running: run [12]/.test(s.run), `Run reads "${s.run}" (frame 71)`);
await shot('k5-03-running.png');

// 5. The agent ends it.
const end = await ended(/^milestone: AI takeover ended \(objective met, overshoot 4 %\) · 2 runs, 2 builds, \d+ min$/);
check(/^milestone: AI takeover ended \(objective met, overshoot 4 %\) · 2 runs, 2 builds, \d+ min$/.test(end), `the milestone (${end})`);
const marked = trailers().filter(t => t.ai);
check(marked.length === 6 && ['Kp → 0.02 (main.cpp)', 'Kp 0.02 to the board', 'run 1 with Kp 0.02', 'Kp → 0.018 (main.cpp)', 'Kp 0.018 to the board', 'run 2 with Kp 0.018']
    .every(r => marked.some(t => t.ai === r)), `six steps, each with its reason (${marked.map(t => t.ai).join(' | ')})`);
check(/^Build /.test(marked.find(t => t.ai === 'Kp → 0.02 (main.cpp)')?.subject ?? '') && /on the board/.test(marked.find(t => t.ai === 'run 2 with Kp 0.018')?.subject ?? ''),
    'the build and the run dots carry them');
check(/stand-in agent: round 2, Kp 0\.018/.test(fs.readFileSync(path.join(setup, 'src/main.cpp'), 'utf8')), 'the agent\'s code change is in main.cpp');
s = await until(state, x => x.aiDots.length >= 4 && !x.status, 15000);
check(s.aiDots.length >= 4 && !s.status && /Run on the board/.test(s.run) && s.button, `the strip shows the AI marks (${s.aiDots.length}); the status bar and Run are back`);
await app.evaluate(`(() => { const d = [...document.querySelectorAll('.ownstudio-timeline-dot.ownstudio-timeline-ai')].pop(); d?.dispatchEvent(new MouseEvent('mouseover', { bubbles: true })); return true; })()`);
const hover = await until(() => app.evaluate(`[...document.querySelectorAll('.ownstudio-timeline-dot.ownstudio-timeline-ai')].pop()?.title ?? ''`),
    h => /\nAI · run 2 with Kp 0\.018\n/.test(h), 15000);
check(/\nAI · run 2 with Kp 0\.018\n/.test(hover), `a dot's hover gives the reason (${hover.replace(/\n/g, ' | ')})`);
await shot('k5-04-milestone.png');
const after = tool('flash');
check(after.code === 4 && /The AI takeover is over: ended by the agent/.test(after.err), `flash after the end is refused (${(/Traceback/.test(after.err) ? after.err.split('\n').slice(-3).join(' | ') : after.err).slice(0, 300)})`);

// 6. Stop.
await handOver();
await answer();
check(await press('.dialogOverlay', 'Start'), 'a second takeover started');
await until(state, x => x.stop, 15000);
check(await press('#theia-statusBar', 'Stop') || await app.evaluate(`(() => { const e = document.querySelector('.ownstudio-takeover-stop'); e?.click(); return !!e; })()`), 'Stop pressed');
const stopped = await ended(/^milestone: AI takeover ended: stopped by the person · /, 120000);
check(/^milestone: AI takeover ended: stopped by the person · \d+ runs?, \d+ builds?, \d+ min$/.test(stopped), `Stop ends it (${stopped})`);
s = await until(state, x => !x.status, 10000);
check(!s.status, 'the status bar is back');
await until(state, x => !/AI running/.test(x.run), 120000);

// 7. The bench changes.
await handOver();
await answer();
check(await press('.dialogOverlay', 'Start'), 'a third takeover started');
await until(state, x => x.stop, 15000);
const file = path.join(setup, 'ownstudio/setup.yaml');
const data = yaml.load(fs.readFileSync(file, 'utf8'));
data.canvas.nodes = data.canvas.nodes.map(n => n.id === 'resistor' ? { ...n, values: { ohm: 10 } } : n);
fs.writeFileSync(file, yaml.dump(data, { noRefs: true }));
const benched = await ended(/^milestone: AI takeover ended: the bench changed on the canvas · /, 120000);
check(/^milestone: AI takeover ended: the bench changed on the canvas · /.test(benched), `a bench change revokes it (${benched})`);
await shot('k5-05-revoked.png');
await until(state, x => !/AI running/.test(x.run), 120000);
check(!fs.existsSync(path.join(setup, 'ownstudio/.requests')) || fs.readdirSync(path.join(setup, 'ownstudio/.requests')).filter(f => !f.endsWith('.answer.json')).length === 0,
    'no request left behind');

check(exceptions.length === 0, `no uncaught exceptions${exceptions.length ? ': ' + exceptions.join(' | ') : ''}`);
console.log(failures ? `${failures} failed` : 'all passed');
app.close();
process.exit(failures ? 1 : 0);
