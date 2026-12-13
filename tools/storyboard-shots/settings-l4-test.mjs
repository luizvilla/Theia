// SPDX-License-Identifier: LGPL-2.1-only
// Slice 3b L4 (frames 46, 56; Q336, Q339, Q340, Q349): Setup settings › People and the gallery of File → Open from
// GitHub…, against the fake GitHub. jean shared twist-boost publicly (his fork of Core); mariana shared buck-mppt
// privately and invited luizvilla. People: OwnTech always followed and fixed; Follow by GitHub name asks for the
// sign-in the first time, refuses a name GitHub does not know, and ⋯ holds Stop following. The gallery: one card
// per shared setup, drawn from its setup.yaml (canvas, author, board, when, the comment), the chips by person, the
// invitation shared with you even from someone not followed; a click makes your copy, the author as a remote, and
// opens it.
//   tools/storyboard-shots/settings-3b-test.sh l4
import * as fs from 'node:fs';
import * as path from 'node:path';
import { execFileSync } from 'node:child_process';
import { chooseMenu, connect, sleep, waitForWindow } from './cdp.mjs';
import { helpers } from './settings-common.mjs';

const [port, setup] = process.argv.slice(2);
const app = await connect(port);
await waitForWindow(app);
await app.send('Page.bringToFront');
const { check, save, until, press, text, done } = helpers(app, setup);
const api = process.env.OWNSTUDIO_GITHUB_API;
const home = process.env.OWNSTUDIO_HOME;
const work = path.dirname(home);
const gitIn = (dir, ...args) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8' }).trim();
const approve = async (userCode, login) => (await fetch(`${api}/_fake/approve`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ user_code: userCode, login }) })).ok;
const type = async (selector, words) => {
    await press(selector);
    await app.evaluate(`(() => { const e = document.querySelector(${JSON.stringify(selector)}); e.select?.(); })()`);
    await app.send('Input.insertText', { text: words });
};
const rows = () => app.evaluate(`[...document.querySelectorAll('[data-people-row]')].map(r => r.dataset.peopleRow).join(',')`);

// --- People (frame 56) ---------------------------------------------------------------------------------------------
await sleep(2000);
await chooseMenu(app, 'Setup', 'Settings…');
await until(`!!document.querySelector('[data-settings-section="people"]')`);
await press('[data-settings-section="people"]');
check(await until(`document.querySelector('[data-people-row]') && [...document.querySelectorAll('[data-people-row]')].length`) === 1, 'People holds one row');
check(await rows() === 'owntech-foundation' && await text('[data-people-fixed]') === 'always followed'
    && await text('[data-people-row="owntech-foundation"] [data-people-shared]') === 'the examples', 'OwnTech, always followed, the examples');
check(!await app.evaluate(`!!document.querySelector('[data-people-menu="owntech-foundation"]')`), 'OwnTech cannot be removed: no ⋯');
check(await app.evaluate(`document.querySelector('[data-people-follow]').disabled`) === true, 'Follow waits for a name');
await save('l4-people');

await type('[data-people-name]', 'jean');
await press('[data-people-follow]');
const code = await until(`document.querySelector('[data-sign-in-code]')?.textContent`);
check(/^\d{4}-\d{4}$/.test(code ?? ''), `Follow asks for the sign-in the first time (${code})`);
check(await approve(code, 'luizvilla'), 'approved on GitHub');
const said = await until(`/^Following/.test(document.querySelector('[data-people-said]')?.textContent ?? '') && document.querySelector('[data-people-said]').textContent`, 30000);
check(/^Following jean/.test(said ?? ''), `and Follow goes on by itself ("${said}")`);
check(await rows() === 'owntech-foundation,jean', 'jean is followed');
check(await until(`document.querySelector('[data-people-row="jean"] [data-people-shared]')?.textContent === '1 shared setup'`, 30000), 'jean: 1 shared setup');
check(JSON.parse(fs.readFileSync(path.join(home, '.auth', 'people.json'), 'utf8')).following.join() === 'jean', 'kept for the person, beside the sign-in');

await type('[data-people-name]', 'nobody-here');
await press('[data-people-follow]');
const refused = await until(`/no one/.test(document.querySelector('[data-people-said]')?.textContent ?? '') && document.querySelector('[data-people-said]').textContent`);
check(refused === 'GitHub has no one called nobody-here', `a name GitHub does not know is refused ("${refused}")`);
await save('l4-people-followed');

await press('[data-people-menu="jean"]');
check(await until(`!!document.querySelector('[data-people-stop="jean"]')`), '⋯ holds Stop following');
await press('[data-people-stop="jean"]');
check(await until(`[...document.querySelectorAll('[data-people-row]')].length === 1`), 'Stop following removes jean');
await type('[data-people-name]', 'jean');
await press('[data-people-follow]');
check(await until(`!!document.querySelector('[data-people-row="jean"]')`, 20000) && !await app.evaluate(`!!document.querySelector('[data-sign-in-code]')`),
    'following again asks for no sign-in');

// --- the gallery (frame 46) ----------------------------------------------------------------------------------------
await chooseMenu(app, 'File', 'Open from GitHub…');
const count = await until(`document.querySelectorAll('[data-gallery-card]').length`, 30000);
check(count === 2, `two cards: jean's shared setup and mariana's invitation (${count})`);
const jean = '[data-gallery-card="jean/Core/buck-voltage-mode"]';
check(await text(`${jean} .ownstudio-gallery-name`) === 'twist-boost' && await text(`${jean} [data-gallery-by]`) === 'jean · Twist · today'
    && await text(`${jean} [data-gallery-what]`) === '“Boost at 48 V, PI retuned”', `jean's card: name, author, board, when, comment ("${await text(`${jean} [data-gallery-by]`)}")`);
check(await app.evaluate(`document.querySelector('${jean} [data-gallery-thumb]')?.dataset.galleryThumb`) === '2', 'its picture is drawn from its canvas: the board and the load');
const mariana = await app.evaluate(`[...document.querySelectorAll('[data-gallery-card]')].map(c => c.dataset.galleryCard).find(k => k.startsWith('mariana/'))`);
check(!!mariana && /mariana invites you · private/.test(await text(`[data-gallery-card="${mariana}"] [data-gallery-by]`))
    && await text(`[data-gallery-card="${mariana}"] [data-gallery-what]`) === '“MPPT on the solar panel, first try”',
    `mariana's private setup shared with you, though not followed (${mariana})`);
check(await app.evaluate(`[...document.querySelectorAll('[data-gallery-chip]')].map(c => c.textContent).join(',')`) === 'All,OwnTech,jean', 'chips: All, OwnTech, jean');
await save('l4-gallery');
await press('[data-gallery-chip="jean"]');
check(await until(`document.querySelectorAll('[data-gallery-card]').length === 1`), 'the jean chip shows his card only');
await press('[data-gallery-chip="owntech-foundation"]');
check(await until(`!!document.querySelector('[data-gallery-empty]')`) && await text('[data-gallery-empty]') === "OwnTech's examples are in File → Examples; nothing shared on GitHub yet.", 'OwnTech: nothing on its Core yet, its examples are in File → Examples');
await press('[data-gallery-chip=""]');

// --- opening a card (Q340) -----------------------------------------------------------------------------------------
await until(`!!document.querySelector('${jean}')`);
await press(jean);
const copy = path.join(home, 'setups', 'twist-boost');
const jeanSetup = path.join(work, 'home-jean', 'setups', 'twist-boost');
const start = Date.now();
while (Date.now() - start < 60000 && !fs.existsSync(path.join(copy, '.git', 'ownstudio-opened.json'))) { await sleep(300); }
check(fs.existsSync(path.join(copy, '.git', 'ownstudio-opened.json')), `a click makes your copy in ${copy}`);
check(gitIn(copy, 'rev-parse', 'HEAD') === gitIn(jeanSetup, 'rev-parse', 'HEAD') && gitIn(copy, 'rev-parse', '--abbrev-ref', '@{upstream}') === 'jean/buck-voltage-mode',
    "on jean's branch, the author as a remote named jean");
check(gitIn(copy, 'remote', 'get-url', 'core') === 'https://github.com/owntech-foundation/Core.git', "and Core's remote, for Updates");
await sleep(3000);
await waitForWindow(app);
check(await until(`document.title.includes('twist-boost') && document.title`, 30000), `and opens it (${await app.evaluate('document.title').catch(() => '')})`);
await save('l4-opened');

app.close();
process.exit(done() ? 1 : 0);
