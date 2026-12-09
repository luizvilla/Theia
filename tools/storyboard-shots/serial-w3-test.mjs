// SPDX-License-Identifier: LGPL-2.1-only
// Slice 3a, W3 (#89), frame 28: a classic example over the serial data link, on the fake Twist.
//
// The setup copy takes TWIST/DC_DC/buck_current_mode's main.cpp and names it as its example; the canvas
// has 30 V on HIGH and 10 Ω on LOW1. The Lab lists "Serial: buck current mode"; its tab opens the fake
// board's console (a fake example that prints its line and takes its characters, every character it
// receives written to a file). OwnStudio's list marks p as switching the converter on: u is sent at once; p asks
// "Send "p"? It switches the converter on." every time: Cancel and Escape send nothing, Send p sends it.
// Round 3 (decision log note on Q290): p dragged first, the order kept; p's mark taken off (asked first), then
// sent at once, then marked again. Then the setup names an example the list does not know: every command is
// unmarked; i asks "Does "i" switch the converter on?" (Cancel keeps nothing; No sends it, and at once from then
// on); p, Yes, goes straight to the power confirmation; the marks are kept in the setup when the tab reopens.
//
// Usage: node serial-w3-test.mjs prepare <setup copy>      (before the app starts)
//        OWNSTUDIO_STORYBOARD_BOARD=1 OWNSTUDIO_STORYBOARD_HIGH=29.9 OWNSTUDIO_STORYBOARD_SERIAL_LOG=<output folder>/sent.txt \
//          run.sh <port> <setup copy> tools/storyboard-shots/serial-w3-test.mjs <setup copy> <output folder>
// (the fake Twist only: never a real board)
import { createRequire } from 'module';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import { fileURLToPath } from 'url';

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const yaml = require(path.join(root, 'app/node_modules/js-yaml'));
const EXAMPLE = 'TWIST/DC_DC/buck_current_mode';
const EXAMPLES = process.env.OWNSTUDIO_EXAMPLES || path.join(os.homedir(), 'code/examples');

if (process.argv[2] === 'prepare') {
    const setup = process.argv[3];
    fs.copyFileSync(path.join(EXAMPLES, EXAMPLE, 'main.cpp'), path.join(setup, 'src/main.cpp'));
    fs.writeFileSync(path.join(setup, 'ownstudio/origin.yaml'), yaml.dump({ example: EXAMPLE }));
    const file = path.join(setup, 'ownstudio/setup.yaml');
    const data = yaml.load(fs.readFileSync(file, 'utf8'));
    data.canvas = {
        nodes: [{ id: 'source', part: 'dc-source', x: 40, y: 60, values: { voltage: 30, limit: 1 } },
            { id: 'board', part: 'twist', x: 300, y: 40 }, { id: 'resistor', part: 'resistor', x: 640, y: 60, values: { ohm: 10 } }],
        wires: [{ from: { node: 'source', port: 'out' }, to: { node: 'board', port: 'HIGH' } },
            { from: { node: 'resistor', port: 'in' }, to: { node: 'board', port: 'LOW1' } }],
        probes: data.canvas?.probes ?? [],
    };
    fs.writeFileSync(file, yaml.dump(data, { noRefs: true }));
    execFileSync('git', ['-C', setup, 'add', '-A']);
    execFileSync('git', ['-C', setup, '-c', 'user.name=test', '-c', 'user.email=test@example.invalid', 'commit', '-qm', `test: ${EXAMPLE}`]);
    process.exit(0);
}

const { chromium } = require(process.env.PLAYWRIGHT_DIR || path.join(os.homedir(), 'code/modular/node_modules/playwright'));
const [port, setup, out = '/tmp/w3'] = process.argv.slice(2);
fs.mkdirSync(out, { recursive: true });
const sentFile = process.env.OWNSTUDIO_STORYBOARD_SERIAL_LOG;
const sent = () => sentFile && fs.existsSync(sentFile) ? fs.readFileSync(sentFile, 'utf8').split('\n').filter(Boolean) : [];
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
    try { await page.screenshot({ path: path.join(out, 'w3-error.png') }); } catch { /* the window is gone */ }
    await finish();
});
if (!sentFile) { console.error('OWNSTUDIO_STORYBOARD_SERIAL_LOG is not set'); process.exit(2); }
fs.rmSync(sentFile, { force: true });

const app = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
const page = app.contexts().flatMap(c => c.pages()).find(p => !p.url().startsWith('devtools'));
await page.waitForSelector('#theia-app-shell', { timeout: 60000 });
await sleep(4000);
const TAB = '.ownstudio-serial-link:not(.lm-mod-hidden)';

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
const openLab = () => palette('OwnStudio: Open Lab', () => quietly(async () => (await page.evaluate(() => document.body.dataset.ownstudioWorkbench)) === 'lab', 4000));
const tab = () => page.evaluate(sel => {
    const w = document.querySelector(sel);
    return w && { open: w.querySelector('[data-serial-open]')?.dataset.serialOpen === 'true',
        columns: w.querySelector('[data-serial-columns]')?.dataset.serialColumns ?? '',
        text: w.querySelector('[data-serial-text]')?.innerText ?? '',
        values: Object.fromEntries([...w.querySelectorAll('[data-serial-value]')].map(r => [r.dataset.serialValue, r.lastElementChild.innerText])),
        unlisted: !!w.querySelector('[data-serial-unlisted]'), refused: w.querySelector('[data-serial-refused]')?.innerText ?? '',
        problem: w.querySelector('[data-serial-problem]')?.innerText ?? '' };
}, TAB);
const dialog = () => page.evaluate(() => {
    const d = document.querySelector('.dialogOverlay .dialogBlock');
    return d ? { title: d.querySelector('.dialogTitle')?.innerText ?? '', text: d.querySelector('.dialogContent')?.innerText ?? '',
        buttons: [...d.querySelectorAll('.dialogControl button')].map(b => b.innerText.trim()) } : undefined;
});
const press = char => page.click(`${TAB} button[data-serial-char="${char}"]`);
const openSerial = async () => {
    await openLab();
    await waitFor('the serial link in the Lab', () => page.evaluate(() => !!document.querySelector('[data-serial-link]')), 15000);
    await page.click('[data-serial-link]');
    await waitFor('the link open', async () => (await tab())?.open, 15000);
};

// ---- the listed example ---------------------------------------------------------------------
await openLab();
await waitFor('the serial link in the Lab', () => page.evaluate(() => !!document.querySelector('[data-serial-link]')), 15000);
const item = await page.evaluate(() => document.querySelector('[data-serial-link]')?.innerText ?? '');
check('the Lab lists the example\'s serial link (frame 28)', /Serial: buck current mode/.test(item) && /example · serial/.test(item), item);
await page.click('[data-serial-link]');
await waitFor('the link open', async () => (await tab())?.open, 15000);
await waitFor('lines from the example', async () => /\d:12\.000:/.test((await tab()).text), 10000);
let t = await tab();
check('the columns of the example\'s lines', t.columns === 'mode · Vref · V1_low_value · V2_low_value · PeakRef', t.columns);
check('its values, idle', t.values.mode === '0' && t.values.Vref === '12', JSON.stringify(t.values));
const kinds = () => page.evaluate(sel => [...document.querySelectorAll(`${sel} [data-serial-char]`)]
    .map(b => `${b.dataset.serialChar}:${b.dataset.kind}`).join(' '), TAB);
const bench = () => page.evaluate(sel => document.querySelector(`${sel} [data-serial-bench]`)?.innerText ?? '', TAB);
const settings = () => { const f = path.join(setup, 'ownstudio/serial.yaml'); return fs.existsSync(f) ? yaml.load(fs.readFileSync(f, 'utf8')).commands : []; };
check('the commands are buttons, marked by OwnStudio\'s list: p switches the converter on', await kinds() === 'h:safe i:safe p:power u:safe d:safe', await kinds());
check('the bench the power commands will name', await bench() === 'Power commands ask first; the bench on the canvas: 30 V on HIGH, 10 Ω on LOW1.', await bench());

await press('u');
await waitFor('u sent', () => sent().includes('u'), 5000);
await waitFor('the reference up', async () => (await tab()).values.Vref === '12.5', 5000);
check('u is sent at once, no question', !(await dialog()) && sent().join('') === 'u', sent().join(''));

await press('p');
await waitFor('the power question', async () => !!(await dialog()), 5000);
let d = await dialog();
check('p asks: it switches the converter on, with the bench on the canvas (frame 28)', d?.title === 'Send "p"? It switches the converter on.'
    && /The bench on the canvas: 30 V on HIGH, 10 Ω on LOW1\./.test(d.text) && /The example says: "power mode"/.test(d.text)
    && /Agents of the AI tab never send characters/.test(d.text) && d.buttons.includes('Send p'), JSON.stringify(d));
await page.screenshot({ path: path.join(out, 'w3-01-power-asked.png') });
await page.click('.dialogControl button:text-is("Cancel")');
await sleep(1500);
check('Cancel sends nothing', !sent().includes('p') && (await tab()).values.mode === '0', sent().join(''));

await press('p');
await waitFor('the power question again', async () => !!(await dialog()), 5000);
await page.click('.dialogControl button:text-is("Send p")');
await waitFor('p sent', () => sent().includes('p'), 5000);
await waitFor('power mode', async () => /power mode/.test((await tab()).text) && (await tab()).values.mode === '1', 5000);
t = await tab();
check('Send p: sent, the example in power mode, LOW1 at the reference', t.values.V1_low_value === '12.5' && /> p {3}\(sent after confirmation\)/.test(t.text), JSON.stringify(t.values));
await page.screenshot({ path: path.join(out, 'w3-02-power-on.png') });
await press('i');
await waitFor('i sent', () => sent().includes('i'), 5000);
await press('p');
check('p asks again the next time', await quietly(async () => (await dialog())?.title === 'Send "p"? It switches the converter on.', 5000));
await page.keyboard.press('Escape');
await sleep(1000);
check('Escape sends nothing', sent().join('') === 'upi', sent().join(''));

// the person's marks and order, kept in the setup
// Playwright over CDP does not drive HTML drag and drop in this Electron window: the drag's events are sent in the page
await page.evaluate(sel => {
    const grip = document.querySelector(`${sel} [data-serial-grip="p"]`), target = document.querySelector(`${sel} [data-serial-command="h"]`);
    const data = new DataTransfer();
    grip.dispatchEvent(new DragEvent('dragstart', { bubbles: true, cancelable: true, dataTransfer: data }));
    target.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: data }));
    target.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: data }));
    grip.dispatchEvent(new DragEvent('dragend', { bubbles: true, cancelable: true, dataTransfer: data }));
}, TAB);
await waitFor('p first', async () => (await kinds()).startsWith('p:'), 5000);
check('drag and drop: p first, the order kept in the setup', (await kinds()) === 'p:power h:safe i:safe u:safe d:safe'
    && settings().map(c => c.send).join('') === 'phiud' && settings().every(c => c.power === undefined), JSON.stringify(settings()));
await page.click(`${TAB} [data-mark-toggle="p"]`);
await waitFor('the unmark question', async () => !!(await dialog()), 5000);
d = await dialog();
check('taking the power mark off asks first', d?.title === '"p" does not switch the converter on?', JSON.stringify(d));
await page.click('.dialogControl button:text-is("It does not")');
await waitFor('p unmarked', async () => (await kinds()).startsWith('p:safe'), 5000);
await press('p');
await waitFor('p sent at once', () => sent().join('') === 'upip', 5000);
check('the person\'s mark: p is sent at once, kept in the setup', !(await dialog()) && settings()[0].power === false, JSON.stringify(settings()[0]));
await page.click(`${TAB} [data-mark-toggle="p"]`);
await waitFor('p marked power again', async () => (await kinds()).startsWith('p:power'), 5000);
await press('p');
check('marked power again: p asks', await quietly(async () => (await dialog())?.title === 'Send "p"? It switches the converter on.', 5000));
await page.keyboard.press('Escape');
await sleep(800);

// ---- an example OwnStudio's list does not know ---------------------------------------------
fs.writeFileSync(path.join(setup, 'ownstudio/origin.yaml'), yaml.dump({ example: 'TWIST/somebody/own_example' }));
fs.rmSync(path.join(setup, 'ownstudio/serial.yaml'), { force: true });
const closeTab = async () => {
    await page.click('.lm-TabBar-tab:has-text("Serial:") .lm-TabBar-tabCloseIcon');
    await waitFor('the tab closed', async () => !(await page.$('.ownstudio-serial-link')), 5000);
};
await closeTab();
fs.rmSync(sentFile, { force: true });
await openSerial();
t = await tab();
const unlistedItem = await page.evaluate(() => document.querySelector('[data-serial-link]')?.innerText ?? '');
check('the Lab\'s list says it is not in OwnStudio\'s list', /Serial: own example/.test(unlistedItem) && /not in OwnStudio's list/.test(unlistedItem), unlistedItem);
check('an unlisted example: every command unmarked', t.unlisted && (await kinds()) === 'h:unmarked i:unmarked p:unmarked u:unmarked d:unmarked', await kinds());
await press('i');
await waitFor('the mark question', async () => !!(await dialog()), 5000);
d = await dialog();
check('an unmarked command asks: does it switch the converter on?', d?.title === 'Does "i" switch the converter on?'
    && d.buttons.join('|') === 'Cancel|No|Yes, it switches it on', JSON.stringify(d));
await page.screenshot({ path: path.join(out, 'w3-03-mark-asked.png') });
await page.click('.dialogControl button[data-mark="cancel"]');
await sleep(1200);
check('Cancel: nothing sent, nothing kept', sent().length === 0 && (await kinds()).includes('i:unmarked'), sent().join(''));
await press('i');
await waitFor('the mark question again', async () => !!(await dialog()), 5000);
await page.click('.dialogControl button[data-mark="safe"]');
await waitFor('i sent', () => sent().includes('i'), 5000);
await press('i');
await waitFor('i sent again', () => sent().join('') === 'ii', 5000);
check('No: i sent, and the next time at once', !(await dialog()) && (await kinds()).includes('i:safe'), sent().join(''));
await press('p');
await waitFor('the mark question for p', async () => (await dialog())?.title === 'Does "p" switch the converter on?', 5000);
await page.click('.dialogControl button[data-mark="power"]');
await waitFor('the power question after Yes', async () => (await dialog())?.title === 'Send "p"? It switches the converter on.', 5000);
await page.click('.dialogControl button:text-is("Send p")');
await waitFor('p sent', () => sent().includes('p'), 5000);
check('Yes: the power confirmation at once, then sent', sent().join('') === 'iip', sent().join(''));
await closeTab();
await openSerial();
check('the marks are kept in the setup: another session knows them', (await kinds()) === 'h:unmarked i:safe p:power u:unmarked d:unmarked', await kinds());
await page.screenshot({ path: path.join(out, 'w3-04-marks-kept.png') });

await finish();
