// SPDX-License-Identifier: LGPL-2.1-only
// K1 (#133): the sign-in runs the agent's own commands; here the stand-in (tools/storyboard-shots/fake-agent-cli.mjs).
import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { authStatus, cancelSignIn, signIn } from './agent-auth.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const FAKE = path.resolve(here, '../../../../../tools/storyboard-shots/fake-agent-cli.mjs');

function setup(state: object, loginMs = 300): { dir: string; file: string } {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'k1-'));
    const file = path.join(dir, 'state.json');
    fs.writeFileSync(file, JSON.stringify(state));
    process.env.OWNSTUDIO_AGENT_CLI = FAKE;
    process.env.OWNSTUDIO_STORYBOARD_AGENT_STATE = file;
    process.env.OWNSTUDIO_STORYBOARD_AGENT_LOGIN_MS = String(loginMs);
    return { dir, file };
}

test('K1: signed out, then the browser login signs in, the page shown while waiting', async () => {
    const { dir } = setup({});
    assert.strictEqual((await authStatus('claude', dir)).state, 'signed-out');
    const waits: string[] = [];
    const after = await signIn('claude', s => waits.push(`${s.state} ${s.url ?? ''}`.trim()), dir);
    assert.deepStrictEqual(after, { id: 'claude', state: 'signed-in', account: 'student@school.fr' });
    assert.deepStrictEqual(waits, ['waiting', 'waiting https://login.invalid/claude/authorize?state=test']);
});

test('K1: once seen signed in, a signed-out answer reads as expired', async () => {
    const { dir, file } = setup({ codex: true });
    assert.strictEqual((await authStatus('codex', dir)).state, 'signed-in');
    fs.writeFileSync(file, JSON.stringify({ codex: false }));
    assert.strictEqual((await authStatus('codex', dir)).state, 'expired');
});

test('K1: Cancel ends the login and signs nothing in', async () => {
    const { dir } = setup({}, 5000);
    const pending = signIn('codex', () => undefined, dir);
    await new Promise(r => setTimeout(r, 300));
    assert.strictEqual((await authStatus('codex', dir)).state, 'waiting');
    cancelSignIn('codex');
    const after = await pending;
    assert.strictEqual(after.state, 'signed-out');
    assert.strictEqual(after.problem, undefined);
});
