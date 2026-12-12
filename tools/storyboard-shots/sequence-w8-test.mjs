// SPDX-License-Identifier: LGPL-2.1-only
// Slice 3a, W8 (#94, Q295): nothing disturbs a running board. On the fake Twist only.
//
// The setup copy holds a DC source on HIGH, a resistor on LOW1, and a sequence (long-run.blockly)
// that lasts about two minutes on the fake board (OWNSTUDIO_STORYBOARD_RUN_PACE=300). While it runs:
// - Upload asks "Upload during a run?": Escape keeps it running, and so does "Keep running";
// - the second run on the board is refused (the button greyed, its sentence as the tooltip);
// - a canvas edit is allowed and noted in the run's record;
// - Build works, and a simulation runs beside the board run;
// - closing OwnStudio asks "Close OwnStudio during a run?": Escape keeps it open.
// The run then ends by itself, its record listing the edit. A second run: Upload, "Stop the run,
// then upload": the run stops, then the upload is done.
//
// Usage: node sequence-w8-test.mjs prepare <setup copy>      (before the app starts)
//        OWNSTUDIO_STORYBOARD_BOARD=1 OWNSTUDIO_STORYBOARD_HIGH=29.9 OWNSTUDIO_STORYBOARD_RUN_PACE=300 \
//          run.sh <port> <setup copy> tools/storyboard-shots/sequence-w8-test.mjs <setup copy> <output folder>
// (the fake Twist only: never a real board)
import { createRequire } from 'module';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import { fileURLToPath } from 'url';

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const lib = path.join(root, 'app/packages/ownstudio-core/lib/common');
const yaml = require(path.join(root, 'app/node_modules/js-yaml'));
const SEQUENCE = 'ownstudio/procedures/long-run.blockly';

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
    const { block } = await import(path.join(lib, 'sequence-steps.js'));
    const { toWorkspaceState } = await import(path.join(lib, 'sequence.js'));
    const sequence = block('seq', { record: 'long-run', title: 'Long run' }, [
        block('set', { name: 'reference', value: '12 V' }),
        block('power', {}, [
            block('wait', { time: '80 ms' }),
            block('wait', { time: '400 ms' }),
            block('check', { signal: 'V_LOW1', value: '12 V', tolerance: '5 %' }),
        ]),
    ]);
    fs.mkdirSync(path.join(setup, 'ownstudio/procedures'), { recursive: true });
    fs.writeFileSync(path.join(setup, SEQUENCE), JSON.stringify(toWorkspaceState(sequence), undefined, 1) + '\n');
    execFileSync('git', ['-C', setup, 'add', '-A']);
    execFileSync('git', ['-C', setup, '-c', 'user.name=test', '-c', 'user.email=test@example.invalid', 'commit', '-qm', 'test: a long run']);
    process.exit(0);
}

const { chromium } = require(process.env.PLAYWRIGHT_DIR || path.join(os.homedir(), 'code/modular/node_modules/playwright'));
const [port, setup, out = '/tmp/w8'] = process.argv.slice(2);
fs.mkdirSync(out, { recursive: true });
const sleep = ms => new Promise(r => setTimeout(r, ms));
const results = { steps: [], failures: [] };
const fail = text => { results.failures.push(text); console.error('FAIL', text); return false; };
const check = (name, ok, detail) => { results.steps.push({ name, ok: !!ok }); if (!ok) fail(`${name}${detail ? `: ${detail}` : ''}`); return !!ok; };
const waitFor = async (what, test, ms = 15000) => {
    const end = Date.now() + ms;
    while (Date.now() < end) {
        if (await test()) return true;
        await sleep(200);
    }
    return fail(`timed out: ${what}`);
};
const quietly = async (test, ms) => { const end = Date.now() + ms; while (Date.now() < end) { if (await test()) return true; await sleep(200); } return false; };
const finish = async () => {
    results.pass = results.failures.length === 0;
    console.log(JSON.stringify(results, null, 1));
    await Promise.race([app.close(), sleep(3000)]);
    process.exit(results.pass ? 0 : 1);
};
process.on('unhandledRejection', async error => {
    console.error(error);
    fail(String(error));
    try { await page.screenshot({ path: path.join(out, 'w8-error.png') }); } catch { /* the window is gone */ }
    await finish();
});

const app = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
const page = app.contexts().flatMap(c => c.pages()).find(p => !p.url().startsWith('devtools'));
await page.waitForSelector('#theia-app-shell', { timeout: 60000 });
await sleep(4000);
const SEQ = '.ownstudio-sequence:not(.lm-mod-hidden)';

async function palette(text, then) {
    for (let attempt = 0; attempt < 3; attempt++) {
        await page.keyboard.press('Escape');
        await page.click('#theia-main-content-panel', { position: { x: 400, y: 300 } }).catch(() => undefined);
        await page.keyboard.press('F1');
        await page.waitForSelector('.quick-input-widget', { state: 'visible', timeout: 10000 });
        await page.keyboard.type(text);
        await sleep(900);
        await page.keyboard.press('Enter');
        if (await then()) return;
        await sleep(800);
    }
    await page.screenshot({ path: path.join(out, 'w8-error.png') });
    fail(`"${text}" did not run from the command palette`);
    await finish();
}
const tab = () => page.evaluate(sel => {
    const w = document.querySelector(sel);
    const button = label => [...(w?.querySelectorAll('.ownstudio-sequence-bar button') ?? [])].find(b => b.textContent.trim() === label);
    const board = button('Run on the board'), simulator = button('Run on the simulator');
    return w && { run: w.querySelector('.ownstudio-sequence-run')?.innerText ?? '', problems: JSON.parse(w.dataset.problems || '[]'),
        board: board && { disabled: board.disabled, title: board.title }, simulator: simulator && { disabled: simulator.disabled, title: simulator.title } };
}, SEQ);
const dialog = () => page.evaluate(() => {
    const d = document.querySelector('.dialogOverlay .dialogBlock');     // the overlay stays; a dialog's block goes when it closes
    return d ? { title: d.querySelector('.dialogTitle')?.innerText ?? '', text: d.querySelector('.dialogContent')?.innerText ?? '',
        buttons: [...d.querySelectorAll('.dialogControl button')].map(b => b.innerText.trim()) } : undefined;
});
const running = async () => /running/.test((await tab())?.run ?? '');
const inspector = () => page.evaluate(() => Object.fromEntries([...document.querySelectorAll('.ownstudio-field')].filter(f => f.offsetParent)
    .map(f => [f.dataset.fieldLabel, f.querySelector('input,select')?.value ?? f.querySelector('b')?.innerText ?? ''])));
const openLab = () => palette('OwnStudio: Open Lab', () => quietly(async () => (await page.evaluate(() => document.body.dataset.ownstudioWorkbench)) === 'lab', 4000));
const openSequence = async () => {
    await page.click(`[data-procedure="${SEQUENCE}"]`);
    await page.waitForSelector(`${SEQ}.ownstudio-sequence-blocks`, { timeout: 15000 });
    await sleep(1500);
};
const runOnBoard = async () => {
    await page.click(`${SEQ} .ownstudio-sequence-bar button:text-is("Run on the board")`);
    await page.waitForSelector('button:text-is("Switch on and run")', { timeout: 10000 });
    await page.click('button:text-is("Switch on and run")');     // the fake board's dialog
};
const records = path.join(setup, 'ownstudio/records');
const allRecords = () => fs.existsSync(records) ? fs.readdirSync(records, { recursive: true }).filter(f => f.endsWith('record.json'))
    .map(f => path.join(records, f)) : [];
const recordsOn = target => allRecords().filter(f => JSON.parse(fs.readFileSync(f, 'utf8')).target === target);
// Only the commits made since the test started: a setup's own history may already hold Flash, Build or 47 Ω dots.
const startedAt = execFileSync('git', ['-C', setup, 'rev-parse', 'HEAD']).toString().trim();
const commits = () => execFileSync('git', ['-C', setup, 'log', '--format=%s', `${startedAt}..HEAD`]).toString().split('\n').filter(Boolean);
// the menus, not the palette: the palette offers the last command used first
async function menu(top, label) {
    await page.keyboard.press('Escape');
    await page.click(`#theia-top-panel .lm-MenuBar-item:has-text("${top}")`);
    await sleep(400);
    const item = page.locator('.lm-Menu .lm-Menu-item:not(.lm-mod-disabled)').filter({ has: page.locator(`.lm-Menu-itemLabel:text-is("${label}")`) }).last();
    await item.hover();
    await sleep(300);
    await item.click();
    await sleep(500);
}
const UPLOAD_ASKED = /^Upload during a run\?$/;
const upload = async () => { await menu('Board', 'Flash'); await waitFor('the upload question', async () => UPLOAD_ASKED.test((await dialog())?.title ?? ''), 6000); };

// ---- the first run: everything that must not disturb it -------------------------------------
await openLab();
await sleep(1500);
await openSequence();
check('the sequence is accepted', (await tab()).problems.length === 0, JSON.stringify((await tab()).problems));
await runOnBoard();
await waitFor('the run started', running, 20000);
const onBoard = recordsOn('board').length;      // the first run's record is the one after these
await sleep(2000);

// Upload: asked; Escape keeps it running
await upload();
let d = await dialog();
check('Upload asks during a run (Q295)', UPLOAD_ASKED.test(d?.title ?? '') && /is running on the board/.test(d.text)
    && d.buttons.includes('Keep running') && d.buttons.includes('Stop the run, then upload'), JSON.stringify(d));
await page.screenshot({ path: path.join(out, 'w8-01-upload-asked.png') });
await page.keyboard.press('Escape');
await sleep(1500);
check('Escape keeps the run going', !(await dialog()) && await running(), (await tab()).run);
await upload();
await page.click('.dialogControl button[data-choice="safe"]');
await sleep(1500);
check('"Keep running" keeps the run going, nothing uploaded', await running() && !commits().some(c => /^Flash/.test(c)), (await tab()).run);

// one run at a time on the board; the simulator stays free
let t = await tab();
check('the second board run is refused, with its sentence', t.board?.disabled && /one run at a time on the board/.test(t.board.title), JSON.stringify(t.board));
check('the simulator stays free beside it', t.simulator && !t.simulator.disabled, JSON.stringify(t.simulator));

// a canvas edit: allowed, then noted in the record
await openLab();
await sleep(1000);
await page.click('.ownstudio-node[data-node-part="resistor"] .ownstudio-node-head');
await waitFor('the resistor in the Inspector', async () => (await inspector()).Value !== undefined, 5000);
await page.fill('input[data-edit="ohm"]', '47');
await page.press('input[data-edit="ohm"]', 'Enter');
await waitFor('the canvas edit committed', () => commits().some(c => /47/.test(c)), 15000);
const edit = commits().find(c => /47/.test(c));
check('a canvas edit is allowed during the run', !!edit && await (async () => { await openSequence(); return running(); })(), edit);

// Build works during the run
const built = commits().filter(c => /^Build/.test(c)).length;
await menu('Board', 'Build');
await waitFor('the build', () => commits().filter(c => /^Build/.test(c)).length > built, 60000);
check('Build works during the run', commits().filter(c => /^Build/.test(c)).length > built && await running());

// a simulation beside the board run: not refused (without a simulator harness the
// simulator itself says it cannot run: the guard's part is only that it starts)
await openSequence();
await page.evaluate(sel => {
    const button = [...document.querySelectorAll(`${sel} .ownstudio-sequence-bar button`)].find(b => b.textContent.trim() === 'Run on the simulator');
    window.w8SimulatorBusy = false;
    new MutationObserver(() => { window.w8SimulatorBusy ||= button.disabled; }).observe(button, { attributes: true });
}, SEQ);
await page.click(`${SEQ} .ownstudio-sequence-bar button:text-is("Run on the simulator")`);
await waitFor('the simulation started', () => page.evaluate(() => window.w8SimulatorBusy), 10000);
await sleep(2000);
const boardGoesOn = await running() && /On the board/.test((await tab()).run);   // read while both run: a real simulation may outlast it
// a setup with a plant simulates for real: a few minutes when the machine is busy
await waitFor('the simulation over', async () => !(await tab()).simulator?.disabled, 900000);
t = await tab();
check('a simulation starts beside the board run, which goes on', await page.evaluate(() => window.w8SimulatorBusy) && boardGoesOn
    && !/one run at a time/.test(t.simulator?.title ?? ''), t.run);

// Closing asks; Escape keeps OwnStudio open
await menu('File', 'Quit');
await waitFor('the close question', async () => (await dialog())?.title === 'Close OwnStudio during a run?', 8000);
d = await dialog();
check('Closing asks during a run', d?.title === 'Close OwnStudio during a run?' && d.buttons.includes('Keep running')
    && d.buttons.includes('Stop the run and close'), JSON.stringify(d));
await page.screenshot({ path: path.join(out, 'w8-02-close-asked.png') });
await page.keyboard.press('Escape');
await sleep(2000);
check('Escape keeps OwnStudio open, the run going', !(await dialog()) && await running());

// the run ends by itself; its record lists the edit
// (a real simulation may end after the board run, and the last run to end is the one shown: so the
// board's end is read from the board button and the board's record, not from the run line)
await waitFor("the first run done", async () => !(await tab()).board?.disabled && recordsOn("board").length > onBoard, 900000);
check('the first run ends by itself', !(await tab()).board?.disabled && recordsOn('board').length > onBoard && !/On the board: cancelled/.test((await tab()).run), (await tab()).run);
const newest = recordsOn('board').sort((x, y) => fs.statSync(y).mtimeMs - fs.statSync(x).mtimeMs)[0];
const record = JSON.parse(fs.readFileSync(newest, 'utf8'));
check('the record lists the canvas edit', (record.changed_during_run ?? []).some(n => /^\d\d:\d\d:\d\d canvas: Resistor 33 Ω → 47 Ω$/.test(n)), JSON.stringify(record.changed_during_run));
const markdown = fs.readFileSync(path.join(path.dirname(newest), 'record.md'), 'utf8');
check('record.md says what changed during the run', /Changed in the setup during the run/.test(markdown) && /47/.test(markdown));
check('the build and the simulation are not edits', !(record.changed_during_run ?? []).some(n => /^(\S+ )?(build|simulate|run):/.test(n)), JSON.stringify(record.changed_during_run));
await page.screenshot({ path: path.join(out, 'w8-03-ended.png') });

// ---- the second run: stop it, then upload ---------------------------------------------------
await runOnBoard();
await waitFor('the second run started', running, 20000);
await sleep(3000);
await upload();
await page.click('.dialogControl button[data-choice="action"]');
await waitFor('the run stopped', async () => !(await running()), 30000);
await waitFor('the upload done', () => commits().some(c => /^Flash/.test(c)), 60000);
check('"Stop the run, then upload": the run stops, then the upload is done', !(await running()) && commits().some(c => /^Flash/.test(c)), (await tab()).run);
check('the board is free again', !(await tab()).board?.disabled, JSON.stringify((await tab()).board));
await page.screenshot({ path: path.join(out, 'w8-04-stopped-uploaded.png') });

await finish();
