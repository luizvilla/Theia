// SPDX-License-Identifier: LGPL-2.1-only
// Slice 3a, W14 (#103, ADR 0037, frame 43): names across panels, checked against the code reading, on the fake Twist.
//
// On a setup made from TWIST/DC_DC/scope_simple_example, with a live bar value on the printed column V1_low_value, one
// on a value the board does not publish (Measurements/rNope_V), and a sequence monitoring V1_LOW: a capture is retrieved,
// then main.cpp renames the column V1_low_value to Vout1 and the scope channel duty_cycle to duty, and is saved. One
// notice lists both. No: the live bar's value is struck through, "no longer in the code", with Rename to…; the capture
// card strikes duty_cycle and dashes duty, "not on the board yet" (the board runs the older build). The code put back,
// renamed again, Rename everywhere: setup.yaml's probe, the sequence's signals and the last capture's channel move, in
// one timeline dot. A channel added (I_high) and not flashed is "not on the board yet"; rNope_V stays "not published".
//
// Usage: node names-w14-test.mjs prepare <setup copy>      (before the app starts)
//        OWNSTUDIO_STORYBOARD_BOARD=1 OWNSTUDIO_STORYBOARD_HIGH=29.9 run.sh <port> <setup copy> tools/storyboard-shots/names-w14-test.mjs <setup copy> <output folder>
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
const EXAMPLE = 'TWIST/DC_DC/scope_simple_example';
const EXAMPLES = process.env.OWNSTUDIO_EXAMPLES || path.join(os.homedir(), 'code/examples');
const SEQUENCE = 'ownstudio/procedures/step-test.blockly';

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
        probes: [{ kind: 'monitor', label: 'V1_LOW', object: 'Serial/V1_low_value' },
            { kind: 'monitor', label: 'NOPE', object: 'Measurements/rNope_V', unit: 'V' }],
    };
    fs.writeFileSync(file, yaml.dump(data, { noRefs: true }));
    const block = (type, fields, text, extra = {}) => ({ type, extraState: { text, fields }, ...extra });
    const sequence = { blocks: { languageVersion: 0, blocks: [block('ownstudio_seq', { record: 'step-test', title: 'Step test' }, 'Setup check', {
        inputs: { STEPS: { block: block('ownstudio_mon', { signals: 'V1_LOW' }, 'Monitor {m:V1_LOW}', {
            next: { block: block('ownstudio_wait', { time: '200 ms' }, 'Wait {v:200 ms}') } }) } } })] } };
    fs.mkdirSync(path.join(setup, 'ownstudio/procedures'), { recursive: true });
    fs.writeFileSync(path.join(setup, SEQUENCE), JSON.stringify(sequence, undefined, 1) + '\n');
    execFileSync('git', ['-C', setup, 'add', '-A']);
    execFileSync('git', ['-C', setup, '-c', 'user.name=test', '-c', 'user.email=test@example.invalid', 'commit', '-qm', `test: ${EXAMPLE}`]);
    process.exit(0);
}

const { chromium } = require(process.env.PLAYWRIGHT_DIR || path.join(os.homedir(), 'code/modular/node_modules/playwright'));
const [port, setup, out = '/tmp/w14'] = process.argv.slice(2);
fs.mkdirSync(out, { recursive: true });
const MAIN = path.join(setup, 'src/main.cpp');
const read = () => fs.readFileSync(MAIN, 'utf8');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const results = { steps: [], failures: [] };
const fail = text => { results.failures.push(text); console.error('FAIL', text); return false; };
const check = (name, ok, detail) => { results.steps.push({ name, ok: !!ok }); console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${!ok && detail ? `: ${detail}` : ''}`); if (!ok) results.failures.push(name); return !!ok; };
const quietly = async (test, ms = 10000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await test()) return true; await sleep(200); } return false; };
const finish = async () => {
    results.pass = results.failures.length === 0;
    console.log(results.pass ? 'all passed' : `${results.failures.length} failed`);
    await Promise.race([app.close(), sleep(3000)]);
    process.exit(results.pass ? 0 : 1);
};
process.on('unhandledRejection', async error => {
    console.error(error);
    fail(String(error));
    try { await page.screenshot({ path: path.join(out, 'w14-error.png') }); } catch { /* the window is gone */ }
    await finish();
});
const setupYaml = () => yaml.load(fs.readFileSync(path.join(setup, 'ownstudio/setup.yaml'), 'utf8'));
const sequence = () => fs.readFileSync(path.join(setup, SEQUENCE), 'utf8');
const git = (...args) => execFileSync('git', ['-C', setup, ...args], { encoding: 'utf8' }).trim();

const ORIGINAL = read();
const COLUMN = '    printk("%.3f:", (double)V1_low_value);';
const CHANNEL = '    scope.connectChannel(duty_cycle, "duty_cycle");';
const renamed = text => text.replace(COLUMN, '    printk("%.3f:", (double)Vout1);').replace(CHANNEL, '    scope.connectChannel(duty_cycle, "duty");');
check('the example prints V1_low_value and records duty_cycle', ORIGINAL.includes(COLUMN) && ORIGINAL.includes(CHANNEL));

const app = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
const page = app.contexts().flatMap(c => c.pages()).find(p => !p.url().startsWith('devtools'));
await page.waitForSelector('#theia-app-shell', { timeout: 60000 });
await sleep(4000);
const TAB = '.ownstudio-serial-link:not(.lm-mod-hidden)';
const BAR = '.ownstudio-live-bar';
const shot = name => page.screenshot({ path: path.join(out, name) });
const has = selector => page.evaluate(s => !!document.querySelector(s), selector);
const attr = (selector, name) => page.evaluate(([s, n]) => document.querySelector(s)?.getAttribute(n) ?? null, [selector, name]);
const cellState = object => attr(`${BAR} [data-live-path="${object}"]`, 'data-live-state');
const cellText = object => page.evaluate(s => document.querySelector(s)?.textContent ?? '', `${BAR} [data-live-path="${object}"]`);
const chipState = name => attr(`${TAB} [data-serial-channel="${name}"]`, 'data-serial-channel-state');
const notices = () => page.evaluate(() => [...document.querySelectorAll('.theia-notification-toasts .theia-notification-list-item')].map(e => e.textContent.trim()).filter(t => t.includes('main.cpp saved:')));
async function answer(label) {
    const done = await page.evaluate(l => {
        const item = [...document.querySelectorAll('.theia-notification-toasts .theia-notification-list-item')].find(e => e.textContent.includes('main.cpp saved:'));
        const button = item && [...item.querySelectorAll('button')].find(b => b.textContent.trim() === l);
        button?.click();
        return !!button;
    }, label);
    await sleep(600);
    return done;
}
async function waitNotice() {
    await quietly(async () => (await notices()).length > 0, 10000);
    return notices();
}

const workbench = async id => {
    if (await page.evaluate(() => document.body.dataset.ownstudioWorkbench) === id) { return; }
    await page.click(id === 'code' ? '[id="shell-tab-explorer-view-container"]' : `[id="shell-tab-ownstudio.left.${id}"]`);
    await quietly(async () => (await page.evaluate(() => document.body.dataset.ownstudioWorkbench)) === id, 6000);
};
await workbench('lab');
if (await quietly(() => has('[data-serial-link]'), 8000)) { await page.click('[data-serial-link]'); }
await quietly(() => has(`${TAB} [data-serial-capture]`), 15000);
check('the serial tab is open on the scope', await has(`${TAB} [data-serial-capture]`));
check('the live bar shows V1_low_value', await quietly(async () => (await cellState('Serial/V1_low_value')) === 'shown', 15000), await cellState('Serial/V1_low_value'));
check('  and rNope_V "not published"', (await cellState('Measurements/rNope_V')) === 'not-published' && /not published/.test(await cellText('Measurements/rNope_V')),
    await cellText('Measurements/rNope_V'));
await page.click(`${TAB} [data-serial-retrieve="r"]`);
check('a capture of the six channels', await quietly(() => has(`${TAB} [data-serial-captured]`), 30000));
check('  every chip as captured', (await chipState('duty_cycle')) === 'shown');

// ---- the rename saved, No ------------------------------------------------------------------------------------------------
fs.writeFileSync(MAIN, renamed(ORIGINAL));
let found = await waitNotice();
check('one notice lists both renames', found.length === 1 && /V1_low_value gone, Vout1 new \(printed column\); duty_cycle gone, duty new \(scope channel\)\. Were they renamed\?/.test(found[0] ?? ''),
    JSON.stringify(found));
check('  and says what Rename changes', /the live bar \(1 value\), 1 sequence \(step-test\), the last capture's channels/.test(found[0] ?? ''), found[0]);
await shot('w14-01-notice.png');
check('No', await answer('No'));
check('  the live bar\'s V1_low_value is struck through, "no longer in the code"', await quietly(async () => (await cellState('Serial/V1_low_value')) === 'gone'
    && /V1_low_value is no longer in the code/.test(await cellText('Serial/V1_low_value')), 6000), await cellText('Serial/V1_low_value'));
check('    with Rename to… Vout1', await page.evaluate(s => [...document.querySelectorAll(`${s} option`)].some(o => o.value === 'Serial/Vout1'), `${BAR} [data-live-rename="Serial/V1_low_value"]`));
check('  the capture card strikes duty_cycle', await quietly(() => has(`${TAB} [data-serial-channel-gone="duty_cycle"]`), 6000));
check('    and dashes duty, "not on the board yet"', await quietly(async () => (await chipState('duty')) === 'not-flashed', 8000), await chipState('duty'));
check('  setup.yaml and the sequence untouched', setupYaml().canvas.probes[0].object === 'Serial/V1_low_value' && sequence().includes('"signals": "V1_LOW"'));
await shot('w14-02-no.png');

// ---- put back, renamed again, Rename everywhere ---------------------------------------------------------------------------------
fs.writeFileSync(MAIN, ORIGINAL);
found = await waitNotice();
check('the code put back: a notice again (the names came back)', found.length === 1, JSON.stringify(found));
await answer('No');
check('  the live bar follows the code again', await quietly(async () => (await cellState('Serial/V1_low_value')) === 'shown', 8000), await cellState('Serial/V1_low_value'));
fs.writeFileSync(MAIN, renamed(ORIGINAL));
found = await waitNotice();
check('renamed again: the notice', found.length === 1, JSON.stringify(found));
check('Rename everywhere', await answer('Rename everywhere'));
check('  setup.yaml\'s probe moves to Serial/Vout1, its label with it', await quietly(() => {
    const probe = setupYaml().canvas.probes[0];
    return probe.object === 'Serial/Vout1' && probe.label === 'VOUT1';
}, 8000), JSON.stringify(setupYaml().canvas.probes[0]));
check('  the sequence monitors VOUT1', sequence().includes('"signals": "VOUT1"') && sequence().includes('{m:VOUT1}'), sequence().match(/"signals": "[^"]*"/)?.[0]);
check('  the last capture\'s channel is duty: no struck chip', await quietly(async () => !(await has(`${TAB} [data-serial-channel-gone="duty_cycle"]`))
    && (await chipState('duty')) === 'shown', 6000), await chipState('duty'));
check('  the live bar shows Vout1', await quietly(async () => (await cellState('Serial/Vout1')) === 'shown', 10000), await cellState('Serial/Vout1'));
check('  one timeline dot for the rename (the canvas commits its edits 10 s after the last)', await quietly(() => /Renamed V1_low_value → Vout1, duty_cycle → duty/.test(git('log', '-5', '--format=%s')), 16000),
    git('log', '-5', '--format=%s'));
check('  carrying the sequence too', git('show', '--stat', '--format=', 'HEAD').includes('step-test.blockly'), git('show', '--stat', '--format=', 'HEAD'));
await shot('w14-03-renamed.png');

// ---- a channel added and not flashed; a value not published ---------------------------------------------------------------------
fs.writeFileSync(MAIN, read().replace('    scope.connectChannel(V_high, "V_high");', '    scope.connectChannel(V_high, "V_high");\n    scope.connectChannel(I_high, "I_high");'));
check('a channel added (I_high): no notice (nothing gone)', await quietly(async () => (await chipState('I_high')) !== null, 8000) && (await notices()).length === 0,
    JSON.stringify(await notices()));
check('  and "not on the board yet" (the board runs the older build)', (await chipState('I_high')) === 'not-flashed'
    && /not on the board yet: build and flash/.test(await attr(`${TAB} [data-serial-channel="I_high"]`, 'title') ?? ''), await chipState('I_high'));
check('rNope_V still "not published"', (await cellState('Measurements/rNope_V')) === 'not-published');
await shot('w14-04-not-flashed.png');
await finish();
