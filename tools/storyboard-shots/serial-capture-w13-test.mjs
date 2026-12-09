// SPDX-License-Identifier: LGPL-2.1-only
// Slice 3a, W13 (#102, ADR 0037, frames 40-42, 44 A): a ScopeMimicry dump over the serial link, on the fake Twist.
//
// On a setup made from TWIST/DC_DC/scope_simple_example (6 channels, 2048 samples, delay 0.2, trigger a_trigger, r
// retrieves): the serial tab's capture card reads the scope from main.cpp (its channels in connectChannel order, the
// trigger read only as a link to its line); the live bar has a capture tile. Retrieve on the tile (r, marked as not
// switching the converter on in OwnStudio's list) shows the progress on the tab and the tile, then the capture: the six names, the trigger
// line at the dump's index (20 % of 2048 samples, 100 µs each), a CSV in ownstudio/records/captures with the names and
// 2048 rows; no dump line reaches the text roll or the values. Cancel during a second dump drops it (no file). The tile
// shows the thumbnail in Code and in Design, and its thumbnail opens the capture.
//
// Usage: node serial-capture-w13-test.mjs prepare <setup copy>      (before the app starts)
//        OWNSTUDIO_STORYBOARD_BOARD=1 OWNSTUDIO_STORYBOARD_HIGH=29.9 OWNSTUDIO_STORYBOARD_SERIAL_LOG=<output folder>/sent.txt \
//          run.sh <port> <setup copy> tools/storyboard-shots/serial-capture-w13-test.mjs <setup copy> <output folder>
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
        probes: [],
    };
    fs.writeFileSync(file, yaml.dump(data, { noRefs: true }));
    execFileSync('git', ['-C', setup, 'add', '-A']);
    execFileSync('git', ['-C', setup, '-c', 'user.name=test', '-c', 'user.email=test@example.invalid', 'commit', '-qm', `test: ${EXAMPLE}`]);
    process.exit(0);
}

const { chromium } = require(process.env.PLAYWRIGHT_DIR || path.join(os.homedir(), 'code/modular/node_modules/playwright'));
const [port, setup, out = '/tmp/w13'] = process.argv.slice(2);
fs.mkdirSync(out, { recursive: true });
const MAIN = path.join(setup, 'src/main.cpp');
const CAPTURES = path.join(setup, 'ownstudio/records/captures');
const sentFile = process.env.OWNSTUDIO_STORYBOARD_SERIAL_LOG;
const sent = () => sentFile && fs.existsSync(sentFile) ? fs.readFileSync(sentFile, 'utf8').split('\n').filter(Boolean) : [];
const captures = () => fs.existsSync(CAPTURES) ? fs.readdirSync(CAPTURES).filter(f => f.endsWith('_capture.csv')).sort() : [];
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
    try { await page.screenshot({ path: path.join(out, 'w13-error.png') }); } catch { /* the window is gone */ }
    await finish();
});

// What the code declares, read here independently of OwnStudio's reader.
const code = fs.readFileSync(MAIN, 'utf8');
const CHANNELS = [...code.matchAll(/scope\.connectChannel\([^,]+,\s*"([^"]+)"\)/g)].map(m => m[1]);
const TRIGGER_LINE = code.split('\n').findIndex(l => /^\s*bool\s+a_trigger\s*\(/.test(l)) + 1;
const SIZE = 2048, DELAY = 0.2, PERIOD_S = 100e-6;
const TRIGGER = Math.round(DELAY * SIZE);

const app = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
const page = app.contexts().flatMap(c => c.pages()).find(p => !p.url().startsWith('devtools'));
await page.waitForSelector('#theia-app-shell', { timeout: 60000 });
await sleep(4000);
const TAB = '.ownstudio-serial-link:not(.lm-mod-hidden)';
const BAR = '.ownstudio-live-bar';
const shot = name => page.screenshot({ path: path.join(out, name) });
const text = selector => page.evaluate(s => document.querySelector(s)?.textContent ?? '', selector);
const attr = (selector, name) => page.evaluate(([s, n]) => document.querySelector(s)?.getAttribute(n) ?? null, [selector, name]);
const has = selector => page.evaluate(s => !!document.querySelector(s), selector);
const dialog = () => page.evaluate(() => {
    const d = document.querySelector('.dialogOverlay .dialogBlock');
    return d ? { title: d.querySelector('.dialogTitle')?.textContent?.trim(), buttons: [...d.querySelectorAll('.dialogControl button')].map(b => b.innerText.trim()) } : undefined;
});

async function palette(label, then) {
    for (let attempt = 0; attempt < 3; attempt++) {
        await page.keyboard.press('Escape');
        await page.click('#theia-main-content-panel', { position: { x: 400, y: 300 } }).catch(() => undefined);
        await page.keyboard.press('F1');
        await page.waitForSelector('.quick-input-widget', { state: 'visible', timeout: 10000 });
        await page.keyboard.type(label);
        await sleep(900);
        await page.keyboard.press('Enter');
        if (await then()) return;
        await sleep(800);
    }
    throw new Error(`"${label}" did not run from the command palette`);
}
const workbench = async id => {
    if (await page.evaluate(() => document.body.dataset.ownstudioWorkbench) === id) { return; }
    await page.click(id === 'code' ? '[id="shell-tab-explorer-view-container"]' : `[id="shell-tab-ownstudio.left.${id}"]`);
    await quietly(async () => (await page.evaluate(() => document.body.dataset.ownstudioWorkbench)) === id, 6000);
    await sleep(800);
};
const openTab = async () => {
    if (await has(`${TAB} [data-serial-capture]`)) { return; }
    if (await quietly(() => has('[data-serial-link]'), 5000)) {
        await page.click('[data-serial-link]');
    } else {
        await palette('OwnStudio: Open the Serial Link', () => quietly(() => has(`${TAB}`), 4000));
    }
    await quietly(() => has(`${TAB} [data-serial-capture]`), 15000);
};

check('the code declares six channels and a trigger', CHANNELS.length === 6 && TRIGGER_LINE > 0, `${CHANNELS} line ${TRIGGER_LINE}`);
await workbench('lab');
await openTab();
check('the serial tab opens', await quietly(async () => (await attr(`${TAB} [data-serial-open]`, 'data-serial-open')) === 'true', 15000));

// ---- the scope read from main.cpp (frame 40) ---------------------------------------------------------------------------
check('the capture card reads the scope: 6 channels, 2048 samples, 20 % before the trigger',
    /6 channels · 2048 samples · 20 % before the trigger · read from main\.cpp/.test(await text(`${TAB} [data-serial-scope]`)), await text(`${TAB} [data-serial-scope]`));
const chips = await page.evaluate(sel => [...document.querySelectorAll(`${sel} [data-serial-channel]`)].map(c => c.dataset.serialChannel), TAB);
check('  its channels in connectChannel order', chips.join(',') === CHANNELS.join(','), chips.join(','));
check(`  the trigger read only, a link to a_trigger() at line ${TRIGGER_LINE}`,
    (await text(`${TAB} [data-serial-trigger]`)).includes(`a_trigger() · main.cpp line ${TRIGGER_LINE}`), await text(`${TAB} [data-serial-trigger]`));
check('  r is Retrieve capture', await has(`${TAB} [data-serial-retrieve="r"]`));
check('the live bar has a capture tile, empty, with r', (await attr(`${BAR} [data-live-capture]`, 'data-live-capture')) === 'none'
    && await has(`${BAR} [data-live-capture-retrieve="r"]`));
await shot('w13-01-scope.png');

// ---- Retrieve from the tile (frames 41, 42) --------------------------------------------------------------------------------
await page.click(`${BAR} [data-live-capture-retrieve="r"]`);
check('Retrieve on the tile sends r at once (OwnStudio\'s list marks it "does not switch the converter on")',
    await quietly(() => sent().includes('r'), 6000) && !(await dialog()), sent().join(''));
check('the progress shows on the tab', await quietly(() => has(`${TAB} [data-serial-receiving]`), 6000));
check('  in view (the tab scrolled to its capture card)', await quietly(() => page.evaluate(sel => {
    const r = document.querySelector(`${sel} [data-serial-receiving]`)?.getBoundingClientRect();
    return !!r && r.top >= 0 && r.bottom <= window.innerHeight && r.height > 0;
}, TAB), 3000));
check('  and on the tile', await quietly(async () => Number(await attr(`${BAR} [data-live-capture]`, 'data-live-capture-receiving')) > 0, 4000));
await shot('w13-02-receiving.png');
check('the capture arrives with the six names', await quietly(async () => (await attr(`${TAB} [data-serial-captured]`, 'data-serial-captured')) === CHANNELS.join(','), 30000),
    await attr(`${TAB} [data-serial-captured]`, 'data-serial-captured'));
const triggerAt = Number(await attr(`${TAB} [data-serial-captured] [data-trigger-at]`, 'data-trigger-at'));
check(`  the trigger line at the dump's index (sample ${TRIGGER}, ${(TRIGGER * PERIOD_S * 1000).toFixed(1)} ms)`,
    Math.abs(triggerAt - TRIGGER * PERIOD_S) < 1e-9 && (await text(`${TAB} [data-serial-captured]`)).includes(`the trigger at sample ${TRIGGER}`), String(triggerAt));
const files = captures();
check('a CSV in ownstudio/records/captures', files.length === 1, files.join(','));
const rows = files.length ? fs.readFileSync(path.join(CAPTURES, files[0]), 'utf8').trim().split('\n') : [];
check('  with the time and the six names', rows[0] === ['t_s', ...CHANNELS].join(','), rows[0]);
check('  and 2048 samples', rows.length === SIZE + 1, String(rows.length - 1));
const first = i => Number(rows[i + 1]?.split(',')[1]);
check('  the fake step sits at the trigger', first(TRIGGER - 1) < 11 && first(TRIGGER) > 11, `${first(TRIGGER - 1)} → ${first(TRIGGER)}`);
const roll = await text(`${TAB} [data-serial-text]`);
check('no dump line reached the text roll', !/begin record|end record|^[0-9a-f]{8}$|^#/m.test(roll), roll.split('\n').filter(l => /record|^[0-9a-f]{8}$/.test(l)).slice(0, 3).join(' | '));
const values = await page.evaluate(sel => [...document.querySelectorAll(`${sel} .ownstudio-serial-values td, ${sel} [data-serial-value]`)].map(e => e.textContent), TAB);
check('  nor the values (the printed line\'s, not hex)', !values.some(v => /[0-9a-f]{8}|nan/i.test(v ?? '')), values.join(' '));
check('the tile shows the capture as a thumbnail', await quietly(async () => (await attr(`${BAR} [data-live-capture]`, 'data-live-capture')) === 'shown'
    && !!(await attr(`${BAR} [data-live-capture] polyline`, 'points')), 4000));
await shot('w13-03-captured.png');

// ---- Cancel drops a dump ------------------------------------------------------------------------------------------------------
await page.click(`${TAB} [data-serial-retrieve="r"]`);
check('a second Retrieve, from the tab', await quietly(() => sent().filter(c => c === 'r').length === 2, 6000) && !(await dialog()));
await quietly(() => has(`${TAB} [data-serial-cancel]`), 6000);
await page.click(`${TAB} [data-serial-cancel]`);
check('Cancel: the progress goes', await quietly(async () => !(await has(`${TAB} [data-serial-receiving]`)), 4000));
await sleep(8000);   // the rest of the fake dump arrives and is dropped
check('  no new file, the last capture kept', captures().length === 1 && (await attr(`${TAB} [data-serial-captured]`, 'data-serial-capture-file'))?.endsWith(files[0]),
    captures().join(','));
check('  and the dump\'s rest never reached the roll', !/^[0-9a-f]{8}$/m.test(await text(`${TAB} [data-serial-text]`)));

// ---- the tile in Code and Design (frame 44 A) ------------------------------------------------------------------------------
for (const id of ['code', 'design']) {
    await workbench(id);
    const shown = await quietly(async () => (await attr(BAR, 'data-mode')) === 'folded' && !(await page.evaluate(s => document.querySelector(s)?.classList.contains('lm-mod-hidden'), BAR))
        && (await attr(`${BAR} [data-live-capture]`, 'data-live-capture')) === 'shown', 6000);
    check(`in ${id === 'code' ? 'Code' : 'Design'}: the bar folded, with the thumbnail`, shown, `${await attr(BAR, 'data-mode')}`);
    await shot(`w13-04-${id}.png`);
}
await page.click(`${BAR} [data-live-capture-show]`);
check('the thumbnail opens the capture in the serial tab', await quietly(async () => page.evaluate(() =>
    document.querySelector('#theia-main-content-panel .lm-TabBar-tab.lm-mod-current .lm-TabBar-tabLabel')?.textContent?.startsWith('Serial')), 6000)
    && await has(`${TAB} [data-serial-captured]`));
await finish();
