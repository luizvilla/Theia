// SPDX-License-Identifier: LGPL-2.1-only
// Slice 3a, W5 (#91), frame 27: instrument drivers, on the fake Twist and a fake SCPI load.
//
// The setup copy holds a DC source on HIGH and an electronic load on LOW1, and a sequence
// (load-steps.blockly) that sets the load's current to 2 A with the power on. Without a driver the
// block says "driver: none, so the person is asked"; run on the board, the tab asks the person and
// waits, and nothing is sent to the load. Then, in the load's Inspector: Driver SCPI, the fake
// load's address, Test (the load's *IDN?); the block says "driver: SCPI <address>"; run again,
// nobody is asked, the load receives CURR 2, and the record names the instrument.
//
// Usage: node sequence-w5-test.mjs prepare <setup copy>      (before the app starts)
//        OWNSTUDIO_STORYBOARD_BOARD=1 OWNSTUDIO_STORYBOARD_HIGH=29.9 \
//          run.sh <port> <setup copy> tools/storyboard-shots/sequence-w5-test.mjs <setup copy> <output folder>
// (the fake Twist and a fake load only: never a real board)
import { createRequire } from 'module';
import { spawn, execFileSync } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import { fileURLToPath } from 'url';

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const lib = path.join(root, 'app/packages/ownstudio-core/lib/common');
const yaml = require(path.join(root, 'app/node_modules/js-yaml'));
const SEQUENCE = 'ownstudio/procedures/load-steps.blockly';

if (process.argv[2] === 'prepare') {
    const setup = process.argv[3];
    const file = path.join(setup, 'ownstudio/setup.yaml');
    const data = yaml.load(fs.readFileSync(file, 'utf8'));
    data.canvas = {
        nodes: [{ id: 'source', part: 'dc-source', x: 40, y: 60, values: { voltage: 30, limit: 1 } },
            { id: 'board', part: 'twist', x: 300, y: 40 }, { id: 'eload', part: 'electronic-load', x: 640, y: 60, values: { current: 1 } }],
        wires: [{ from: { node: 'source', port: 'out' }, to: { node: 'board', port: 'HIGH' } },
            { from: { node: 'eload', port: 'in' }, to: { node: 'board', port: 'LOW1' } }],
        probes: data.canvas?.probes ?? [],
    };
    fs.writeFileSync(file, yaml.dump(data, { noRefs: true }));
    const { block } = await import(path.join(lib, 'sequence-steps.js'));
    const { toWorkspaceState } = await import(path.join(lib, 'sequence.js'));
    const sequence = block('seq', { record: 'load-steps', title: 'Load steps' }, [
        block('set', { name: 'reference', value: '12 V' }),
        block('power', {}, [
            block('wait', { time: '80 ms' }),
            block('instr', { instrument: 'Electronic load on LOW1', setting: 'current', value: '2 A' }),
            block('wait', { time: '200 ms' }),
            block('check', { signal: 'V_LOW1', value: '12 V', tolerance: '5 %' }),
        ]),
    ]);
    fs.mkdirSync(path.join(setup, 'ownstudio/procedures'), { recursive: true });
    fs.writeFileSync(path.join(setup, SEQUENCE), JSON.stringify(toWorkspaceState(sequence), undefined, 1) + '\n');
    execFileSync('git', ['-C', setup, 'add', '-A']);
    execFileSync('git', ['-C', setup, '-c', 'user.name=test', '-c', 'user.email=test@example.invalid', 'commit', '-qm', 'test: a bench with an electronic load']);
    process.exit(0);
}

const { chromium } = require(process.env.PLAYWRIGHT_DIR || path.join(os.homedir(), 'code/modular/node_modules/playwright'));
const [port, setup, out = '/tmp/w5'] = process.argv.slice(2);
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

// the fake SCPI load, on its own port; every line it receives goes to a file
const loadPort = 15000 + Math.floor(Math.random() * 5000);
const loadLog = path.join(out, 'load-lines.txt');
fs.rmSync(loadLog, { force: true });
const fakeLoad = spawn(process.env.OWNSTUDIO_PYTHON || '/data/ownstudio/build/venv-mission/bin/python',
    ['-m', 'ownstudio_lab.fake_instruments', 'electronic-load', String(loadPort), loadLog],
    { env: { ...process.env, PYTHONPATH: path.join(root, 'app/python') }, stdio: ['ignore', 'pipe', 'inherit'] });
await new Promise(resolve => fakeLoad.stdout.once('data', resolve));
const address = `127.0.0.1:${loadPort}`;
const received = () => fs.existsSync(loadLog) ? fs.readFileSync(loadLog, 'utf8').split('\n').filter(Boolean) : [];
const finish = async () => {
    fakeLoad.kill();
    results.pass = results.failures.length === 0;
    console.log(JSON.stringify(results, null, 1));
    await Promise.race([app.close(), sleep(3000)]);
    process.exit(results.pass ? 0 : 1);
};
process.on('unhandledRejection', async error => {
    console.error(error);
    fail(String(error));
    try { await page.screenshot({ path: path.join(out, 'w5-error.png') }); } catch { /* the window is gone */ }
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
    throw new Error(`"${text}" did not run from the command palette`);
}
const quietly = async (test, ms) => { const end = Date.now() + ms; while (Date.now() < end) { if (await test()) return true; await sleep(200); } return false; };
const tab = () => page.evaluate(sel => {
    const w = document.querySelector(sel);
    return w && { run: w.querySelector('.ownstudio-sequence-run')?.innerText ?? '', problems: JSON.parse(w.dataset.problems || '[]'),
        ask: w.querySelector('[data-sequence-ask]')?.dataset.sequenceAsk,
        note: w.querySelector('[data-driver-note]')?.getAttribute('data-driver-note') ?? '' };
}, SEQ);
const inspector = () => page.evaluate(() => Object.fromEntries([...document.querySelectorAll('.ownstudio-field')].filter(f => f.offsetParent)
    .map(f => [f.dataset.fieldLabel, f.querySelector('input,select')?.value ?? f.querySelector('b')?.innerText ?? ''])));
const inspectorNote = field => page.evaluate(field => document.querySelector(`[data-note-field="${field}"]`)?.innerText ?? '', field);

const openLab = () => palette('OwnStudio: Open Lab', () => quietly(async () => (await page.evaluate(() => document.body.dataset.ownstudioWorkbench)) === 'lab', 4000));
const selectLoad = async () => {
    await page.click('.ownstudio-node[data-node-part="electronic-load"] .ownstudio-node-head');
    await waitFor('the load in the Inspector', async () => (await inspector()).Driver !== undefined, 5000);
};
const openSequence = async () => {
    await page.click(`[data-procedure="${SEQUENCE}"]`);
    await page.waitForSelector(`${SEQ}.ownstudio-sequence-blocks`, { timeout: 15000 });
    const hide = await page.$(`${SEQ} .ownstudio-sequence-bar button:text-is("Hide the Python")`);
    if (hide) { await hide.click(); }       // the blocks have the room, so the pictures show the block's note
    await sleep(1500);
};
const runOnBoard = async () => {
    await page.click(`${SEQ} .ownstudio-sequence-bar button:text-is("Run on the board")`);
    await page.waitForSelector('button:text-is("Switch on and run")', { timeout: 10000 });
    await page.click('button:text-is("Switch on and run")');     // the fake board's dialog
};
const records = path.join(setup, 'ownstudio/records');
const newest = () => fs.readdirSync(records, { recursive: true }).filter(f => f.endsWith('record.json'))
    .map(f => path.join(records, f)).sort((x, y) => fs.statSync(y).mtimeMs - fs.statSync(x).mtimeMs)[0];

// ---- the Lab: the electronic load, no driver ------------------------------------------------
await openLab();
await sleep(1500);
const addBench = await page.$('[data-add-bench]');
if (addBench) { await addBench.scrollIntoViewIfNeeded(); await addBench.click(); await sleep(1500); }
check('Parts offers the electronic load and the multimeter', await page.evaluate(() =>
    ['Electronic load', 'Multimeter'].every(n => [...document.querySelectorAll('[data-part-name], .ownstudio-part')].some(e => e.textContent.includes(n)))));
await selectLoad();
let i = await inspector();
check('the load\'s Inspector: Driver none, the person asked', i.Driver === 'none' && i['In a sequence'] === 'the person is asked', JSON.stringify(i));

// ---- the sequence without a driver: asked, waits, nothing sent -------------------------------
await openSequence();
let t = await tab();
check('the sequence is accepted', t.problems.length === 0, JSON.stringify(t.problems));
check('the block says the person is asked (frame 27)', t.note === 'driver: none, so the person is asked', t.note);
await page.screenshot({ path: path.join(out, 'w5-01-no-driver.png') });
await runOnBoard();
await waitFor('the first run started', async () => /running/.test((await tab()).run), 15000);
await waitFor('the question', async () => /Electronic load on LOW1's current to 2 A/.test((await tab()).ask ?? ''), 30000);
await sleep(1500);
t = await tab();
check('the run waits for the person', /running/.test(t.run) && !!t.ask, t.run);
check('nothing is sent to the load', received().length === 0, received().join(' | '));
await page.screenshot({ path: path.join(out, 'w5-02-asked.png') });
await page.click(`${SEQ} [data-sequence-ask] button:text-is("Yes")`);
await waitFor('the run done', async () => /passed|criterion failed|could not run/.test((await tab()).run), 30000);
check('the run passed', /On the board: passed/.test((await tab()).run), (await tab()).run);

// ---- the driver in the Inspector: SCPI, the fake load's address, Test -----------------------
await openLab();
await sleep(1000);
await selectLoad();
await page.selectOption('select[data-edit="driver"]', 'SCPI');
await waitFor('the Address field', async () => (await inspector()).Address !== undefined, 5000);
await page.fill('input[data-edit="driver-address"]', 'http://load');
await page.press('input[data-edit="driver-address"]', 'Enter');
await sleep(500);
check('a URL is refused as an address', /is not an address/.test(await inspectorNote('Address')), await inspectorNote('Address'));
await page.fill('input[data-edit="driver-address"]', address);
await page.press('input[data-edit="driver-address"]', 'Enter');
await sleep(800);
check('the address says how it is reached', (await inspectorNote('Address')) === `SCPI over the network, 127.0.0.1 port ${loadPort}.`, await inspectorNote('Address'));
await page.click('[data-action="Test"]');
await waitFor('the load answers Test', async () => (await inspectorNote('Driver')).startsWith('✓'), 10000);
check('Test shows the load\'s identity', (await inspectorNote('Driver')) === '✓ OwnTech,FAKE-LOAD,0,1.0', await inspectorNote('Driver'));
i = await inspector();
check('the Inspector: SCPI, its address, set by its driver', i.Driver === 'SCPI' && i.Address === address && i['In a sequence'] === 'set by its driver on the board', JSON.stringify(i));
await sleep(1500);      // the canvas is saved
const saved = yaml.load(fs.readFileSync(path.join(setup, 'ownstudio/setup.yaml'), 'utf8')).canvas.nodes.find(n => n.id === 'eload');
check('setup.yaml keeps the driver on the node', saved?.driver?.kind === 'scpi' && saved.driver.address === address, JSON.stringify(saved));
await page.screenshot({ path: path.join(out, 'w5-03-inspector.png') });

// ---- the same sequence with the driver: nobody asked, CURR 2 sent ---------------------------
fs.rmSync(loadLog, { force: true });
await openSequence();
t = await tab();
check('the block names its driver', t.note === `driver: SCPI ${address}`, t.note);
await runOnBoard();
await waitFor('the second run started', async () => /running/.test((await tab()).run), 15000);    // not the first run's "passed"
let asked = false;
await waitFor('the run done', async () => {
    const now = await tab();
    asked ||= !!now.ask;
    return /passed|criterion failed|could not run/.test(now.run);
}, 30000);
t = await tab();
check('the run passed, nobody asked', /On the board: passed/.test(t.run) && !asked, t.run);
check('the load received CURR 2, after its *IDN?', received()[0] === '*IDN?' && received().includes('CURR 2'), received().join(' | '));
const record = JSON.parse(fs.readFileSync(newest(), 'utf8'));
const shown = await page.evaluate(sel => {
    const block = [...document.querySelectorAll(`${sel} [data-driver-note]`)].find(e => !e.closest('.blocklyFlyout'));
    const area = document.querySelector(`${sel} .injectionDiv`)?.getBoundingClientRect();
    const r = block?.getBoundingClientRect();
    return !!r && !!area && r.height > 0 && r.top >= area.top && r.top < area.bottom;
}, SEQ);
check('after the run the blocks are still drawn in their area', shown);
check('the record names the instrument', record.versions?.['instrument: Electronic load on LOW1'] === 'OwnTech,FAKE-LOAD,0,1.0', JSON.stringify(record.versions));
await page.screenshot({ path: path.join(out, 'w5-04-driven.png') });

await finish();
