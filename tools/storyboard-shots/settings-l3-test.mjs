// SPDX-License-Identifier: LGPL-2.1-only
// Slice 3b L3 (frames 45, 57; Q330, Q333, Q337, Q338, Q349): sign-in and Setup settings › Sharing, against the fake
// GitHub. No sign-in is asked at start; Sharing says Share will ask; Private is the default, What is it? comes from
// the last milestone, what is shared is on hover. Share asks for the sign-in by device flow (a code, GitHub opened
// in the browser), then goes on by itself once the code is approved: a private repository with the branch and its
// timeline, never the records; Invite… by GitHub names; Public then pushes to the person's fork of Core, made if
// missing, and says that anyone can see it.
//   tools/storyboard-shots/settings-3b-test.sh l3
import * as fs from 'node:fs';
import { chooseMenu, connect, sleep, waitForWindow } from './cdp.mjs';
import { helpers } from './settings-common.mjs';

const [port, setup] = process.argv.slice(2);
const app = await connect(port);
await waitForWindow(app);
await app.send('Page.bringToFront');
const { check, save, git, dots, until, press, text, done } = helpers(app, setup);
const api = process.env.OWNSTUDIO_GITHUB_API;
const root = process.env.OWNSTUDIO_GITHUB_ROOT;
const branch = git('symbolic-ref', '--short', 'HEAD').trim();
const onGitHub = (owner, repo, ref) => {
    try { return git('--git-dir', `${root}/${owner}/${repo}.git`, 'rev-parse', '--verify', '--quiet', ref).trim(); } catch { return ''; }
};
const lsGitHub = (owner, repo, ref) => {
    try { return git('--git-dir', `${root}/${owner}/${repo}.git`, 'ls-tree', '-r', '--name-only', ref).split('\n'); } catch { return null; }
};
const fakeState = () => JSON.parse(fs.readFileSync(`${root}/github.json`, 'utf8'));
const approve = async (userCode, login) => (await fetch(`${api}/_fake/approve`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ user_code: userCode, login }) })).ok;
const opened = () => process.env.OWNSTUDIO_OPEN_LOG && fs.existsSync(process.env.OWNSTUDIO_OPEN_LOG) ? fs.readFileSync(process.env.OWNSTUDIO_OPEN_LOG, 'utf8') : '';

// --- nothing asked at start (Q349) ----------------------------------------------------------------------
await sleep(3000);
check(!await app.evaluate(`!!document.querySelector('[data-sign-in]')`) && !fs.existsSync(`${process.env.OWNSTUDIO_HOME}/.auth/github.json`),
    'no sign-in asked at start');
await chooseMenu(app, 'Setup', 'Settings…');
await until(`!!document.querySelector('[data-settings-section="sharing"]')`);
await press('[data-settings-section="sharing"]');
check(!!await until(`!!document.querySelector('[data-sharing-share]')`), 'Sharing is there');
check(await text('[data-sharing-account]') === 'Share asks you to sign in to GitHub', `"${await text('[data-sharing-account]')}"`);
check(await app.evaluate(`document.querySelector('[data-sharing-visibility]')?.dataset.sharingVisibility`) === 'private', 'Private is the default');
check(await app.evaluate(`document.querySelector('[data-sharing-what]')?.value`) === 'Buck at 12 V, PI tuned'
    && /^from your last milestone/.test(await text('[data-sharing-row="what"] .ownstudio-settings-row-line')), 'What is it? comes from the last milestone');
const hover = await app.evaluate(`document.querySelector('[data-sharing-hover]')?.title ?? ''`);
check(/Not shared: the records/.test(hover) && /Shared: the canvas, the firmware, the reports/.test(hover), 'what is shared is on hover');
check(await app.evaluate(`document.querySelector('[data-sharing-invite]')?.disabled`) === true, 'Invite… waits for the first private Share');
await save('l3-sharing');

// --- Share asks for the sign-in, then goes on by itself ---------------------------------------------------
await press('[data-sharing-share]');
const code = await until(`document.querySelector('[data-sign-in-code]')?.textContent`);
check(/^\d{4}-\d{4}$/.test(code ?? ''), `Share asks for the sign-in with a code (${code})`);
await save('l3-sign-in');
await press('[data-sign-in-open]');
await sleep(1000);
check(/github\.com\/login\/device/.test(opened()), `GitHub's device page opens in the browser (${opened().trim()})`);
check(await approve(code, 'luizvilla'), 'the person approves the code on GitHub');
const said = await until(`/^Shared/.test(document.querySelector('[data-sharing-said]')?.textContent ?? '') && document.querySelector('[data-sharing-said]').textContent`, 30000);
check(said === 'Shared privately.', `and Share goes on by itself ("${said}")`);
check(!await app.evaluate(`!!document.querySelector('[data-sign-in]')`) && await text('[data-sharing-account]') === 'signed in as luizvilla', 'signed in as luizvilla');
const head = git('rev-parse', 'HEAD').trim();
check(onGitHub('luizvilla', 'twist-buck', branch) === head, `the branch and its timeline are on luizvilla/twist-buck (${branch})`);
check(fakeState().repos['luizvilla/twist-buck']?.private === true && !fakeState().repos['luizvilla/twist-buck']?.parent, 'a private repository, not a fork');
const files = lsGitHub('luizvilla', 'twist-buck', branch);
check(!!files && !files.some(f => f.startsWith('ownstudio/records/')), 'the records are not shared');
check(dots()[0] === 'shared: Buck at 12 V, PI tuned', `one dot keeps What is it? in setup.yaml ("${dots()[0]}")`);
check(await app.evaluate(`document.querySelector('[data-sharing-link]')?.dataset.sharingLink`) === `https://github.com/luizvilla/twist-buck/tree/${branch}`,
    'the link to it, with Copy');
await save('l3-shared-private');

// --- Invite… ---------------------------------------------------------------------------------------------------
await press('[data-sharing-invite]');
await until(`!!document.querySelector('[data-sharing-invite-names]')`);
await press('[data-sharing-invite-names]');
await app.send('Input.insertText', { text: 'jean marie' });
await press('[data-sharing-invite-confirm]');
const invited = await until(`document.querySelector('[data-sharing-invited]')?.dataset.sharingInvited`, 15000);
check(invited === 'jean,marie', `Invite… by GitHub names: ${invited}`);
check(JSON.stringify(fakeState().repos['luizvilla/twist-buck']?.invited) === '["jean","marie"]', 'GitHub holds the invitations');
await save('l3-invited');

// --- Public: the person's fork of Core ---------------------------------------------------------------------------
await press('[data-sharing-visibility]');
check(/anyone can see it/.test(await text('[data-sharing-public-note]')), `Public says anyone can see it ("${await text('[data-sharing-public-note]')}")`);
check(!await app.evaluate(`!!document.querySelector('[data-sharing-row="invited"]')`), 'and has no invitations');
await press('[data-sharing-share]');
const said2 = await until(`document.querySelector('[data-sharing-said]')?.textContent === 'Shared.' && 'Shared.'`, 30000);
check(said2 === 'Shared.', 'Share again, as Public, without asking for the sign-in again');
check(fakeState().repos['luizvilla/core']?.parent === 'owntech-foundation/Core' && onGitHub('luizvilla', 'Core', branch) === git('rev-parse', 'HEAD').trim(),
    "the branch is on luizvilla's fork of Core, made because it was missing");
check(await app.evaluate(`document.querySelector('[data-sharing-link]')?.dataset.sharingLink`) === `https://github.com/luizvilla/Core/tree/${branch}`, 'the link follows');
check(git('status', '--porcelain').trim() === '', 'the setup is clean');

app.close();
process.exit(done() ? 1 : 0);
