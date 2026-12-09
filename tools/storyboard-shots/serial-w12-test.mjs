// SPDX-License-Identifier: LGPL-2.1-only
// Slice 3a, W12 (#101, ADR 0037): serial commands both ways, on the code reading, on the fake Twist.
//
// On W3's setup (TWIST/DC_DC/buck_current_mode, listed): a command of the person's own typed in the tab (x, "my test
// command") becomes a stub case and a menu line in main.cpp, a button, and a code dot; its × takes it out again (main.cpp
// as it was). Written into, the stub is the person's: no ×. A case written by hand in main.cpp (k) is a button by itself.
// k marked "does not switch the converter on", then renamed j in main.cpp: k is struck through, "no longer in the code",
// never sent; Rename to… j moves the mark. A marked j taken out of the code, then Remove: gone from the setup. main.cpp
// saved with an error: the tab says so, keeps its buttons greyed and writes nothing. With unsaved changes in main.cpp the
// add is refused, "Save main.cpp first".
//
// Usage: node serial-w3-test.mjs prepare <setup copy>      (W3's setup, before the app starts)
//        OWNSTUDIO_STORYBOARD_BOARD=1 OWNSTUDIO_STORYBOARD_HIGH=29.9 OWNSTUDIO_STORYBOARD_SERIAL_LOG=<output folder>/sent.txt \
//          run.sh <port> <setup copy> tools/storyboard-shots/serial-w12-test.mjs <setup copy> <output folder>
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
const { chromium } = require(process.env.PLAYWRIGHT_DIR || path.join(os.homedir(), 'code/modular/node_modules/playwright'));
const [port, setup, out = '/tmp/w12'] = process.argv.slice(2);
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
    try { await page.screenshot({ path: path.join(out, 'w12-error.png') }); } catch { /* the window is gone */ }
    await finish();
});
const settings = () => { const f = path.join(setup, 'ownstudio/serial.yaml'); return fs.existsSync(f) ? yaml.load(fs.readFileSync(f, 'utf8')).commands : []; };
const git = (...args) => execFileSync('git', ['-C', setup, ...args], { encoding: 'utf8' }).trim();
const codeDots = () => git('log', '--format=%s').split('\n').filter(s => /Serial: command/.test(s)).length;

const app = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
const page = app.contexts().flatMap(c => c.pages()).find(p => !p.url().startsWith('devtools'));
await page.waitForSelector('#theia-app-shell', { timeout: 60000 });
await sleep(4000);
const TAB = '.ownstudio-serial-link:not(.lm-mod-hidden)';
const shot = name => page.screenshot({ path: path.join(out, name) });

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
const chars = () => page.evaluate(sel => [...document.querySelectorAll(`${sel} button[data-serial-char]`)].map(b => b.dataset.serialChar).join(''), TAB);
const has = selector => page.evaluate(([sel, s]) => !!document.querySelector(`${sel} ${s}`), [TAB, selector]);
const refused = () => page.evaluate(sel => document.querySelector(`${sel} [data-serial-refused]`)?.innerText ?? '', TAB);
const add = async (char, text) => {
    await page.fill(`${TAB} input[data-serial-new-char]`, char);
    await page.fill(`${TAB} input[data-serial-new-text]`, text);
    await page.click(`${TAB} button[data-serial-add]`);
};

await openLab();
await quietly(() => page.evaluate(() => !!document.querySelector('[data-serial-link]')), 15000);
await page.click('[data-serial-link]');
check('the serial tab opens', await quietly(async () => page.evaluate(sel => document.querySelector(`${sel} [data-serial-open]`)?.dataset.serialOpen === 'true', TAB), 15000));
const original = read();
const before = await chars();
check('its commands are the code\'s', before === 'hipudrs' || before.length >= 4, before);

// ---- a command of the person's own ------------------------------------------------------------------------------
const dots0 = codeDots();
await add('x', 'my test command');
check('Add writes a stub case into main.cpp', await quietly(() => /case 'x':\n\s*printk\("my test command\\n"\);\n\s*\/\* OwnStudio: write what 'x' does here \*\/\n\s*break;/.test(read())), read().slice(0, 0));
check('  and its line in the h menu', /press x : my test command/.test(read()));
check('  a button x by itself', await quietly(async () => (await chars()).includes('x')), await chars());
check('  with its ×: still OwnStudio\'s', await quietly(() => has('[data-serial-remove="x"]')));
check('  and a code dot', await quietly(async () => codeDots() === dots0 + 1, 10000), `${dots0} → ${codeDots()}`);
await shot('w12-01-added.png');
await page.click(`${TAB} [data-serial-remove="x"]`);
check('× takes it out: main.cpp as it was', await quietly(() => read() === original));
check('  the button goes', await quietly(async () => !(await chars()).includes('x')));

// ---- a stub written into is the person's ---------------------------------------------------------------------------
await add('x', 'my test command');
await quietly(() => /case 'x':/.test(read()));
await quietly(() => has('[data-serial-remove="x"]'));
fs.writeFileSync(MAIN, read().replace("/* OwnStudio: write what 'x' does here */", "/* OwnStudio: write what 'x' does here */\n            Vref = 10.0;"));
check('written into, the stub is the person\'s: no ×', await quietly(async () => !(await has('[data-serial-remove="x"]')) && (await chars()).includes('x')));

// ---- a case by hand is a button --------------------------------------------------------------------------------------
fs.writeFileSync(MAIN, read().replace("case 'x':", "case 'k':\n            Vref = 11.0;\n            break;\n        case 'x':"));
check('a case written by hand (k) is a button by itself', await quietly(async () => (await chars()).includes('k')), await chars());

// ---- a mark whose case left the code -----------------------------------------------------------------------------------
await page.click(`${TAB} [data-mark-toggle="k"]`);
await quietly(() => page.evaluate(() => !!document.querySelector('.dialogOverlay .dialogBlock')), 5000);
await page.click('.dialogControl button[data-mark="safe"]');
check('k marked "does not switch the converter on"', await quietly(() => settings().some(c => c.send === 'k' && c.power === false)), JSON.stringify(settings()));
fs.writeFileSync(MAIN, read().replace("case 'k':", "case 'j':"));
check('k renamed j in main.cpp: k struck through, "no longer in the code"', await quietly(() => has('[data-serial-gone="k"]')));
check('  and not a button any more; j is', !(await page.evaluate(sel => !!document.querySelector(`${sel} button[data-serial-char="k"]`), TAB)) && (await chars()).includes('j'));
check('  the mark is still in the setup', settings().some(c => c.send === 'k' && c.power === false));
await shot('w12-02-gone.png');
await page.selectOption(`${TAB} select[data-serial-rename="k"]`, 'j');
check('Rename to… j moves the mark', await quietly(() => settings().some(c => c.send === 'j' && c.power === false) && !settings().some(c => c.send === 'k')), JSON.stringify(settings()));
check('  k is gone from the tab', await quietly(async () => !(await has('[data-serial-gone="k"]'))));
fs.writeFileSync(MAIN, read().replace(/case 'j':\n\s*Vref = 11\.0;\n\s*break;\n\s*/, ''));
check('j taken out of the code: struck through', await quietly(() => has('[data-serial-gone="j"]')));
await page.click(`${TAB} [data-serial-forget="j"]`);
check('  Remove: gone from the setup and the tab', await quietly(async () => !settings().some(c => c.send === 'j') && !(await has('[data-serial-gone="j"]'))));

// ---- main.cpp that does not read ------------------------------------------------------------------------------------------
const good = read();
fs.writeFileSync(MAIN, good.replace("case 'x':", "case 'x':\n            Vref = (10.0;"));
check('main.cpp saved with an error: the tab says so', await quietly(async () => /main\.cpp has an error at line \d+: showing the last version that read/.test(await page.evaluate(sel => document.querySelector(`${sel} [data-serial-stale]`)?.innerText ?? '', TAB))));
check('  the buttons stay, greyed', (await chars()).includes('x') && await has('.ownstudio-serial-greyed'));
check('  and nothing can be added', await page.evaluate(sel => document.querySelector(`${sel} button[data-serial-add]`)?.disabled === true, TAB));
await shot('w12-03-stale.png');
fs.writeFileSync(MAIN, good);
check('fixed: the sentence goes', await quietly(async () => !(await has('[data-serial-stale]'))));

// ---- unsaved changes ------------------------------------------------------------------------------------------------------
await page.keyboard.press('Escape');
await page.keyboard.press('Control+p');
await sleep(800);
await page.keyboard.type('main.cpp');
await sleep(1200);
await page.keyboard.press('Enter');
await quietly(() => page.evaluate(() => document.querySelector('#theia-main-content-panel .lm-TabBar-tab.lm-mod-current .lm-TabBar-tabLabel')?.textContent === 'main.cpp'), 8000);
await page.click('#theia-main-content-panel .monaco-editor .view-lines');
await page.keyboard.press('Control+End');
await page.keyboard.type('\n// my note\n');
await sleep(500);
await openLab();
await quietly(() => page.evaluate(() => !!document.querySelector('[data-serial-link]')), 10000);
await page.click('[data-serial-link]');
await quietly(() => has('input[data-serial-new-char]'), 8000);
await add('y', 'another');
check('with unsaved changes the add is refused: "Save main.cpp first"', await quietly(async () => /Save main\.cpp first/.test(await refused())), await refused());
check('  main.cpp untouched', read() === good);
await shot('w12-04-save-first.png');
await finish();
