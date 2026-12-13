// SPDX-License-Identifier: LGPL-2.1-only
// Slice 3b L5 (frames 48–55; Q335, Q340–Q342): Get them, against the fake GitHub. luizvilla opened jean's twist-boost
// from the gallery; jean shared 3 more dots since. Updates holds one line for jean with Get them, nothing fetched into
// the work; every dot jean made carries a "j". Case 1: Get them moves the person to jean's last dot, Back to where I
// was is one click. Case 2: after a dot of the person's own, jean's next dots go on jean's lane and the person stays.
// Case 6: jean's setup gone, the line says so with Try again, and the timeline does not change.
//   tools/storyboard-shots/settings-3b-test.sh l5
import * as fs from 'node:fs';
import * as path from 'node:path';
import { execFileSync } from 'node:child_process';
import { chooseMenu, connect, sleep, waitForWindow } from './cdp.mjs';
import { helpers } from './settings-common.mjs';

const [port, setup] = process.argv.slice(2);
const app = await connect(port);
await waitForWindow(app);
await app.send('Page.bringToFront');
const { check, save, git, until, press, text, done } = helpers(app, setup);
const root = process.env.OWNSTUDIO_GITHUB_ROOT;
const work = path.dirname(process.env.OWNSTUDIO_HOME);
const jean = path.join(work, 'home-jean', 'setups', 'twist-boost');
const branch = git('symbolic-ref', '--short', 'HEAD').trim();
const lane = `by-jean/${branch}`;
const head = () => git('rev-parse', 'HEAD').trim();
const jeanHead = () => execFileSync('git', ['-C', jean, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
/** jean makes dots and shares again, from jean's own OwnStudio home and account. */
const jeanShares = (...events) => execFileSync(process.env.OWNSTUDIO_PYTHON, ['-c', `
import os, sys
from ownstudio_lab import setups as su, sharing
jean = ${JSON.stringify(jean)}
for e in sys.argv[1:]:
    open(os.path.join(jean, "ownstudio", "notes.txt"), "a").write(e + "\\n")
    su.commit_event(jean, e, "jean: " + e)
sharing.share(jean, "public", "Boost at 48 V, PI retuned")`, ...events], { env: { ...process.env, OWNSTUDIO_HOME: path.join(work, 'home-jean') } });
const toast = () => app.evaluate(`[...document.querySelectorAll('.theia-notification-toasts .theia-notification-list-item')].map(t => t.textContent).join(' | ')`);
const toastButton = async label => {
    const at = await app.evaluate(`(() => { const b = [...document.querySelectorAll('.theia-notification-toasts .theia-notification-list-item button')]
        .find(x => x.textContent.trim() === ${JSON.stringify(label)}); if (!b) return null; const r = b.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
    if (!at) { return false; }
    await app.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: at.x, y: at.y });
    await sleep(200);
    await app.click(at.x, at.y);
    return true;
};
const toUpdates = async () => {
    await chooseMenu(app, 'Setup', 'Settings…');
    await until(`!!document.querySelector('[data-settings-section="updates"]')`);
    await press('[data-settings-section="updates"]');
};
const sub = () => text('[data-updates-sub="colleague"]');

// --- the line in Updates (frame 48), nothing fetched into the work ---------------------------------------------------
await sleep(2000);
const before = head();
check(!!await until(`document.querySelectorAll('.ownstudio-timeline-line-row [data-by="jean"]').length > 0`, 20000),
    'the dots that came with the copy carry jean\'s initial');
await toUpdates();
check(await until(`document.querySelector('[data-updates-sub="colleague"]')?.textContent.startsWith('3 new dots')`, 30000), `one line for jean: "${await sub()}"`);
check(await text('[data-updates-line="colleague"] .ownstudio-settings-row-name') === 'jean · twist-boost', 'jean · twist-boost');
check(await sub() === '3 new dots · today · “Boost at 48 V, PI retuned”', 'how many, when, what it is');
check(await text('[data-updates-action^="colleague:"]') === 'Get them', 'with Get them');
check(head() === before && git('rev-parse', `jean/${branch}`).trim() === before, 'nothing fetched into the work');
await save('l5-updates');

// --- case 1: nothing changed here, you move (frame 50) -----------------------------------------------------------------
await press('[data-updates-action="colleague:get"]');
const said1 = await until(`[...document.querySelectorAll('.theia-notification-toasts .theia-notification-list-item')].map(t => t.textContent).find(t => t.includes('last dot'))`, 30000);
check(/You are now on jean's last dot, milestone: 48 V\. Your files are jean's\./.test(said1 ?? ''), `case 1: "${said1}"`);
check(head() === jeanHead() && git('symbolic-ref', '--short', 'HEAD').trim() === branch, "you are on jean's last dot, on your branch");
check(await until(`document.querySelector('[data-updates-sub="colleague"]')?.textContent === 'up to date · got 3 dots just now'`, 15000), `the line: "${await sub()}"`);
check(await until(`document.querySelectorAll('.ownstudio-timeline-lane').length === 0`), 'no lane: jean\'s dots joined your line');
await save('l5-case1');
check(await toastButton('Back to where I was'), 'Back to where I was is one click');
check(await until(`document.querySelector('.ownstudio-timeline-body')?.dataset.head === ${JSON.stringify(before)}`, 15000) && head() === before, 'and you are back where you were');
await press('[data-action="back"]');
check(await until(`document.querySelector('.ownstudio-timeline-body')?.dataset.head === ${JSON.stringify(jeanHead())}`, 15000), 'Back to latest returns to jean\'s last dot');

// --- case 2: your own dots meanwhile, jean's go on their lane (frame 51) ----------------------------------------------
fs.appendFileSync(path.join(setup, 'ownstudio', 'mine.txt'), 'my change\n');
execFileSync(process.env.OWNSTUDIO_PYTHON, ['-m', 'ownstudio_lab.setups', 'event', setup, 'design', 'my design change'], { env: process.env });
const mine = head();
jeanShares('build', 'run');
await toUpdates();
await press('[data-updates-action^="colleague:look"]');
check(await until(`document.querySelector('[data-updates-sub="colleague"]')?.textContent.startsWith('2 new dots')`, 30000), `Look for updates: "${await sub()}"`);
await press('[data-updates-action="colleague:get"]');
const said2 = await until(`[...document.querySelectorAll('.theia-notification-toasts .theia-notification-list-item')].map(t => t.textContent).find(t => t.includes('own lane'))`, 30000);
check(/jean's 2 dots are on their own lane, below yours\. You stay where you are\./.test(said2 ?? ''), `case 2: "${said2}"`);
check(head() === mine, 'you stay where you are');
check(await until(`!!document.querySelector('[data-lane="${lane}"]')`, 15000), `jean's lane (${lane})`);
check(await text(`[data-lane="${lane}"] .ownstudio-timeline-lane-name`) === `jean · ${branch}`, `named "jean · ${branch}"`);
check(await app.evaluate(`document.querySelectorAll('[data-lane="${lane}"] [data-by="jean"]').length`) >= 1
    && !await app.evaluate(`!!document.querySelector('.ownstudio-timeline-line-row [data-commit="${mine}"] [data-by]')`), 'their dots carry "j", yours none');
check(await until(`document.querySelector('[data-updates-sub="colleague"]')?.textContent === 'up to date · got 2 dots just now'`, 20000), `the line: "${await sub()}"`);
await save('l5-case2');

// --- case 6: cannot be reached (frame 55) ------------------------------------------------------------------------------
const strip = await app.evaluate(`document.querySelector('.ownstudio-timeline-rows')?.innerHTML`);
fs.renameSync(path.join(root, 'jean', 'Core.git'), path.join(root, 'jean', 'Core.gone'));
await press('[data-updates-action^="colleague:look"]');
check(await until(`document.querySelector('[data-updates-sub="colleague"]')?.textContent.startsWith('cannot be reached')`, 30000), `the line says so: "${await sub()}"`);
check(await text('[data-updates-action^="colleague:"]') === 'Try again', 'with Try again');
check(await app.evaluate(`document.querySelector('.ownstudio-timeline-rows')?.innerHTML`) === strip && head() === mine, 'the timeline does not change');
await save('l5-case6');
fs.renameSync(path.join(root, 'jean', 'Core.gone'), path.join(root, 'jean', 'Core.git'));
await press('[data-updates-action="colleague:retry"]');
check(await until(`document.querySelector('[data-updates-sub="colleague"]')?.textContent.startsWith('up to date')`, 30000), `Try again: "${await sub()}"`);
check(git('status', '--porcelain').trim() === '', 'the setup is clean');

app.close();
process.exit(done() ? 1 : 0);
