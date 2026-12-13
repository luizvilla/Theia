// SPDX-License-Identifier: LGPL-2.1-only
// Slice 3b L6 (frame 31; Q334, Q343): Edit this library, Done editing, Propose to OwnTech…, against the stand-in and
// the fake GitHub. ⋯ › Edit this library makes a copy in libs/<name> at its pin and opens its first header; the row
// says "your change ✎". Done editing… asks one line, commits in the copy and pins the setup to it ("not shared yet"
// on the pin's hover). Propose to OwnTech… fills its line from the commit messages, asks for the sign-in, pushes the
// commit to the person's fork, opens the pull request; its state is a chip that follows GitHub.
//   tools/storyboard-shots/settings-3b-test.sh l6
import * as fs from 'node:fs';
import * as path from 'node:path';
import { execFileSync } from 'node:child_process';
import { chooseMenu, connect, sleep, waitForWindow } from './cdp.mjs';
import { helpers } from './settings-common.mjs';

const [port, setup] = process.argv.slice(2);
const app = await connect(port);
await waitForWindow(app);
await app.send('Page.bringToFront');
const { check, save, dots, until, press, text, done } = helpers(app, setup);
const api = process.env.OWNSTUDIO_GITHUB_API;
const root = process.env.OWNSTUDIO_GITHUB_ROOT;
const lib = 'control_library';
const row = `[data-library="${lib}"]`;
const clone = path.join(setup, 'libs', lib);
const gitIn = (dir, ...args) => { try { return execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8' }).trim(); } catch { return ''; } };
const approve = async (userCode, login) => (await fetch(`${api}/_fake/approve`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ user_code: userCode, login }) })).ok;
const fake = () => JSON.parse(fs.readFileSync(`${root}/github.json`, 'utf8'));
const menu = async action => {
    await press(`[data-library-more="${lib}"]`);
    const there = await until(`!!document.querySelector('${row} [data-library-action="${action}"]')`, 5000);
    if (there) { await press(`${row} [data-library-action="${action}"]`); }
    return !!there;
};
const pinned = () => /control_library = (\S+)/.exec(fs.readFileSync(path.join(setup, 'src', 'app.ini'), 'utf8'))?.[1];

await sleep(2000);
await chooseMenu(app, 'Setup', 'Settings…');
await until(`!!document.querySelector('${row}')`, 20000);
const before = pinned();

// --- Edit this library -----------------------------------------------------------------------------------------------
check(await menu('edit'), '⋯ holds Edit this library');
check(!!await until(`document.querySelector('${row} [data-library-chip]')?.textContent === 'your change ✎'`, 30000), 'the row says "your change ✎"');
check(fs.existsSync(path.join(clone, '.git')) && gitIn(clone, 'rev-parse', 'HEAD') === before.split('#')[1], `a copy in libs/${lib}, at its pin`);
check(pinned() === `symlink://libs/${lib}`, `lib_deps points at it (${pinned()})`);
check(dots()[0] === `library ${lib}: editing`, `one dot ("${dots()[0]}")`);
check(!!await until(`[...document.querySelectorAll('.p-TabBar-tabLabel, .lm-TabBar-tabLabel')].some(t => t.textContent === 'pid.h')`, 15000), 'its first header opens');
check(/^A copy to change, in libs\/control_library/.test(await text(`${row} [data-library-said]`)), 'and the row says what to do next');
await save('l6-editing');

// --- Done editing… ---------------------------------------------------------------------------------------------------
fs.writeFileSync(path.join(clone, 'src', 'pid.h'), '// my faster PI anti-windup\n');
await chooseMenu(app, 'Setup', 'Settings…');
await until(`!!document.querySelector('${row}')`);
check(await menu('done'), '⋯ holds Done editing…');
await until(`!!document.querySelector('${row} [data-library-form="done"]')`);
await press(`${row} [data-library-form-text]`);
await app.send('Input.insertText', { text: 'Filters: faster PI anti-windup' });
await press(`${row} [data-library-form-confirm]`);
check(!!await until(`/^Kept/.test(document.querySelector('${row} [data-library-said]')?.textContent ?? '')`, 20000), 'Done editing keeps it');
const head = gitIn(clone, 'rev-parse', 'HEAD');
check(gitIn(clone, 'log', '-1', '--format=%s') === 'Filters: faster PI anti-windup', 'committed in the copy with that line');
check(dots()[0] === `library ${lib}: edited, at ${head.slice(0, 7)}` && fs.readFileSync(path.join(setup, 'src', 'app.ini'), 'utf8').includes(`at ${head}`),
    `the setup pinned to it, one dot ("${dots()[0]}")`);
check(/edited here, not shared yet/.test(await app.evaluate(`document.querySelector('${row} [data-library-pin]')?.title ?? ''`)), 'the pin says "not shared yet"');
await save('l6-done');

// --- Propose to OwnTech… -----------------------------------------------------------------------------------------------
check(await menu('propose'), '⋯ holds Propose to OwnTech…');
check(await until(`document.querySelector('${row} [data-library-form-text]')?.value`, 10000) === 'Filters: faster PI anti-windup', 'its line comes from the commit messages');
await press(`${row} [data-library-form-confirm]`);
const code = await until(`document.querySelector('[data-sign-in-code]')?.textContent`);
check(/^\d{4}-\d{4}$/.test(code ?? ''), `it asks for the sign-in (${code})`);
await save('l6-propose-sign-in');
check(await approve(code, 'luizvilla'), 'approved on GitHub');
const said = await until(`/^Proposed/.test(document.querySelector('${row} [data-library-said]')?.textContent ?? '') && document.querySelector('${row} [data-library-said]').textContent`, 30000);
check(said === 'Proposed to OwnTech: pull request #1.', `and goes on by itself ("${said}")`);
const pr = fake().pulls?.[0] ?? {};
check(pr.base_repo === 'owntech-foundation/control_library' && pr.head === 'luizvilla:ownstudio/buck-voltage-mode' && pr.title === 'Filters: faster PI anti-windup',
    `the pull request on OwnTech's library (${pr.head} → ${pr.base_repo})`);
check(gitIn(`${root}/luizvilla/control_library.git`, 'rev-parse', 'ownstudio/buck-voltage-mode') === head, "the commit is on the person's fork");
check(pinned() === `https://github.com/luizvilla/control_library.git#${head}` && !fs.existsSync(clone), 'lib_deps is a pinned URL again, the copy gone');
check(await until(`document.querySelector('${row} [data-library-proposal]')?.textContent`, 15000) === 'proposed · #1', 'the chip: proposed · #1');
check(await text(`${row} [data-library-chip]`) === 'your change, on your fork', 'and "your change, on your fork"');
check(!await app.evaluate(`[...document.querySelectorAll('.p-TabBar-tabLabel, .lm-TabBar-tabLabel')].some(t => t.textContent.startsWith('pid.h'))`),
    "the copy's editor closed with it");
check(await until(`document.querySelector('${row} .ownstudio-settings-row-line')?.textContent === 'PI, PID and filters for the control law'`, 20000),
    'its line read again, from the fork');
await save('l6-proposed');

// --- OwnTech merges it: the chip follows when Settings opens -----------------------------------------------------------
await fetch(`${api}/repos/owntech-foundation/control_library/pulls/1`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ state: 'closed', merged: true }) });
await chooseMenu(app, 'Setup', 'Settings…');
check(await until(`document.querySelector('${row} [data-library-proposal]')?.textContent === 'merged by OwnTech · #1'`, 30000), 'merged by OwnTech · #1');
check(gitIn(setup, 'status', '--porcelain') === '', 'the setup is clean');
await save('l6-merged');

app.close();
process.exit(done() ? 1 : 0);
