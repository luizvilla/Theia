// SPDX-License-Identifier: LGPL-2.1-only
// Slice 3b L2 (frames 47, 48; Q328, Q332, Q346, Q350): Setup settings › Updates on the stand-in GitHub. Something new
// in Core and in a library waits before the window starts: the daily check puts a dot on the gear, no pop-up; the
// gear then opens Updates, where Core and the libraries each have one line and one button, the commits on hover;
// nothing is applied by itself. Libraries' Update moves the pin as one dot; Core's Update is one dot. A Core update
// that conflicts changes nothing and says "Conflicts in 1 file"; Resolve… opens the three-way merge editor on a
// separate copy; Finish merge refuses while a conflict is left, then puts the merge on a lane; Abort drops the copy.
//   tools/storyboard-shots/settings-3b-test.sh l2
import * as fs from 'node:fs';
import * as path from 'node:path';
import { connect, sleep, waitForWindow } from './cdp.mjs';
import { helpers } from './settings-common.mjs';

const [port, setup] = process.argv.slice(2);
const app = await connect(port);
await waitForWindow(app);
await app.send('Page.bringToFront');
const { check, save, git, read, dots, until, press, python, text, done } = helpers(app, setup);
const head = () => git('rev-parse', 'HEAD').trim();
const sub = id => text(`[data-updates-sub="${id}"]`);
/** The line's main button (the last one: Show the files and Abort stand before Finish merge). */
const action = id => app.evaluate(`[...document.querySelectorAll('[data-updates-line="${id}"] [data-updates-action]')].pop()?.dataset.updatesAction ?? ''`);
const toSettings = async () => {
    await app.evaluate(`(() => { const t = [...document.querySelectorAll('#theia-main-content-panel .lm-TabBar-tab')].find(t => t.textContent.includes('Setup settings'));
        if (t) t.dataset.settingsTab = '1'; })()`);
    await press('[data-settings-tab="1"] .lm-TabBar-tabLabel');
    return until(`!!document.querySelector('[data-updates-line="core"]')?.getClientRects().length`);
};
const coreCommit = (files, message) => python(`from ownstudio_lab import standin; import os
print(standin.commit(standin.bare_path(os.environ['OWNSTUDIO_GITHUB_ROOT'], 'owntech-foundation', 'Core'), ${JSON.stringify(files)}, ${JSON.stringify(message)}))`);
const toasts = () => app.evaluate(`document.querySelectorAll('.theia-notification-list-item, .theia-notification-toast-container .theia-notification-list-item').length`);
const pinOf = name => (read('src/app.ini').match(new RegExp(`${name} = \\S+#([0-9a-f]{40})`)) ?? [])[1];
const start = head();
const firstPin = pinOf('control_library');

// --- the daily check: a dot on the gear, no pop-up ------------------------------------------------------------
await app.evaluate(`document.querySelector('[data-workbench="code"], #ownstudio-workbench-code')?.click()`);
const dot = await until(`document.querySelector('[data-libraries-gear]')?.dataset.news === 'true'`, 60000);
check(!!dot, 'the daily check puts a dot on the gear beside LIBRARIES');
check(await toasts() === 0, 'and no pop-up');
check(head() === start && pinOf('control_library') === firstPin && !fs.existsSync(path.join(setup, 'zephyr/new_board.txt')),
    'nothing applied by itself');
await save('l2-gear-dot');

// --- the gear opens Updates; one line each, one button, the commits on hover -------------------------------------
check(await press('[data-libraries-gear]'), 'the gear is there');
check(!!await until(`!!document.querySelector('[data-settings-body="updates"] [data-updates-line="core"]')`), 'the gear opens Setup settings on Updates');
await until(`/new commit/.test(document.querySelector('[data-updates-sub="core"]')?.textContent ?? '')`);
check(/^1 new commit · checked /.test(await sub('core')), `Core: "${await sub('core')}"`);
check(await action('core') === 'core:update' && await text('[data-updates-action="core:update"]') === 'Update', 'Look for updates became Update');
const coreHover = await app.evaluate(`document.querySelector('[data-updates-hover="core"]')?.title ?? ''`);
check(/Spin: a new board file/.test(coreHover), `the commits on hover ("${coreHover}")`);
check(await sub('libraries') === '1 update: control_library', `Libraries: "${await sub('libraries')}"`);
const libHover = await app.evaluate(`document.querySelector('[data-updates-hover="libraries"]')?.title ?? ''`);
check(libHover === 'control_library: 1 new commit\n· Filters: faster PI anti-windup', `the library's commits on hover ("${libHover.replace(/\n/g, ' / ')}")`);
check(/Never installed by itself/.test(await text('.ownstudio-settings-note')), 'the note says nothing is installed by itself');
await sleep(500);
check(!await app.evaluate(`!!document.querySelector('[data-updates-dot]')`) && await app.evaluate(`document.querySelector('[data-libraries-gear]')?.dataset.news`) === 'false',
    'once Updates is seen, the dots go');
check(head() === start, 'still nothing applied');
await save('l2-updates');

// --- Libraries: Update moves the pin, one dot -----------------------------------------------------------------------
await press('[data-updates-action="libraries:update"]');
await until(`document.querySelector('[data-updates-sub="libraries"]')?.textContent === 'up to date'`);
check(dots()[0] === 'library update: control_library' && pinOf('control_library') !== firstPin, `the libraries' Update is one dot that moves the pin ("${dots()[0]}")`);
check(/^Updated: control_library [0-9a-f]{7} → [0-9a-f]{7}\. One dot on the timeline\.$/.test(await text('[data-updates-said="libraries"]')),
    `it says so ("${await text('[data-updates-said="libraries"]')}")`);

// --- Core: Update is one dot ----------------------------------------------------------------------------------------
const before = dots().length;
await press('[data-updates-action="core:update"]');
await until(`/^up to date/.test(document.querySelector('[data-updates-sub="core"]')?.textContent ?? '')`);
check(dots().length === before + 1 && /^OwnTech Core: 1 new commit \([0-9a-f]{7}\)$/.test(dots()[0]), `Core's Update is one dot ("${dots()[0]}")`);
check(fs.existsSync(path.join(setup, 'zephyr/new_board.txt')) && git('status', '--porcelain').trim() === '', 'Core\'s file is in, the setup clean');
const updateDots = await until(`document.querySelectorAll('#ownstudio\\\\.timeline [data-dot-event="update"], #ownstudio\\\\.timeline [data-event="update"]').length`, 8000);
check(updateDots >= 1, `the timeline shows it (${updateDots ?? 0})`);

// --- a conflicting Core update: nothing changes; Resolve…, Finish merge --------------------------------------------
const conflict = async (n) => {
    fs.writeFileSync(path.join(setup, 'zephyr/boards/README'), `mine ${n}\n`);
    git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qam', `my README ${n}`);
    coreCommit({ 'zephyr/boards/README': `Core's ${n}\n` }, `Core: README ${n}`);
    await press('[data-updates-action="core:look"]');
    await until(`document.querySelector('[data-updates-action="core:update"]')`);
    await press('[data-updates-action="core:update"]');
    return until(`/^Conflicts in/.test(document.querySelector('[data-updates-sub="core"]')?.textContent ?? '')`);
};
await conflict(1);
const mine = head();
check(await sub('core') === 'Conflicts in 1 file' && await action('core') === 'core:resolve', `a conflicting update waits: "${await sub('core')}", Resolve…`);
check(head() === mine && read('zephyr/boards/README') === 'mine 1\n' && git('worktree', 'list').trim().split('\n').length === 1, 'and nothing changed');
await save('l2-conflicts');
await press('[data-updates-action="core:resolve"]');
const merge = await until(`[...document.querySelectorAll('#theia-main-content-panel .lm-TabBar-tab')].some(t => /README/.test(t.textContent)) && !!document.querySelector('.theia-merge-editor, [class*="merge-editor"]')`, 15000);
check(!!merge, 'Resolve… opens the three-way merge editor');
await sleep(1500);
check(await toasts() === 0, 'with no pop-up (the git extension does not offer the separate copy as a repository)');
await until(`document.querySelector('[data-updates-action="core:finish"]')`);
check(await action('core') === 'core:finish' && /^Resolving on a separate copy: 1 file$/.test(await sub('core')), `Core: "${await sub('core')}", Finish merge`);
const copy = python(`from ownstudio_lab import updates; print(updates.status(${JSON.stringify(setup)})['resolving']['path'])`);
check(copy !== setup && fs.existsSync(path.join(copy, 'zephyr/boards/README')) && head() === mine, `the merge is on a separate copy (${path.basename(copy)}); the setup untouched`);
await save('l2-merge-editor');
// Back to Settings, Finish before resolving: refused.
check(await toSettings(), 'back to Setup settings');
await press('[data-updates-action="core:finish"]');
const refused = await until(`/still to resolve/.test(document.querySelector('[data-updates-said="core"]')?.textContent ?? '') && document.querySelector('[data-updates-said="core"]').textContent`);
check(/still to resolve: zephyr\/boards\/README/.test(refused), `Finish merge refuses while a conflict is left ("${refused}")`);
fs.writeFileSync(path.join(copy, 'zephyr/boards/README'), 'mine 1 and Core\'s 1\n');
await press('[data-updates-action="core:finish"]');
const finished = await until(`/lane core-/.test(document.querySelector('[data-updates-said="core"]')?.textContent ?? '') && document.querySelector('[data-updates-said="core"]').textContent`);
const lane = (/lane (core-[0-9a-f]+)/.exec(finished ?? '') ?? [])[1];
check(!!lane && git('show', `${lane}:zephyr/boards/README`) === "mine 1 and Core's 1\n", `Finish merge puts the merge on a lane (${lane})`);
check(head() === mine && !fs.existsSync(copy), 'the setup is as it was, the separate copy gone');
const lanes = await until(`(() => { const l = [...document.querySelectorAll('[data-lane], [data-more-lane]')].map(e => e.dataset.lane ?? e.dataset.moreLane).join(','); return l.includes(${JSON.stringify(lane ?? '-')}) && l; })()`, 10000);
check((lanes ?? '').includes(lane), `the timeline shows the lane (${lanes})`);

// --- Abort -------------------------------------------------------------------------------------------------------
await conflict(2);
await press('[data-updates-action="core:resolve"]');
await until(`document.querySelector('[data-updates-action="core:abort"]')`);
await toSettings();
const copy2 = python(`from ownstudio_lab import updates; print(updates.status(${JSON.stringify(setup)})['resolving']['path'])`);
const mine2 = head();
await press('[data-updates-action="core:abort"]');
await until(`/^Conflicts in/.test(document.querySelector('[data-updates-sub="core"]')?.textContent ?? '')`);
check(!fs.existsSync(copy2) && head() === mine2 && git('status', '--porcelain').trim() === '', 'Abort drops the separate copy; the setup is as it was');
check(await action('core') === 'core:resolve', 'the conflicts still wait, to resolve later');

app.close();
process.exit(done() ? 1 : 0);
