// SPDX-License-Identifier: LGPL-2.1-only
// K1 (#133, Q365, frame 68): reading the agents' sign-in, and what the AI tab's rows say.
import * as assert from 'assert';
import { test } from 'node:test';
import { AUTH_COMMANDS, agentRow, loginUrl, readAuthStatus, signInFirst } from './agent-auth.js';
import { agentCli } from './agent-pins.js';

const linux = { platform: 'linux', arch: 'x64', musl: false };

test('K1: each agent\'s own commands, run with the binary OwnStudio installed', () => {
    assert.deepStrictEqual(AUTH_COMMANDS.claude, { status: ['auth', 'status', '--json'], login: ['auth', 'login', '--claudeai'] });
    assert.deepStrictEqual(AUTH_COMMANDS.codex, { status: ['login', 'status'], login: ['login'] });
    assert.strictEqual(agentCli('claude', linux), 'node_modules/@anthropic-ai/claude-agent-sdk-linux-x64/claude');
    assert.strictEqual(agentCli('claude', { platform: 'win32', arch: 'x64', musl: false }), 'node_modules/@anthropic-ai/claude-agent-sdk-win32-x64/claude.exe');
    assert.match(agentCli('codex', linux)!, /^node_modules\/@openai\/codex-linux-x64\/vendor\/.*\/bin\/codex$/);
    assert.strictEqual(agentCli('codex', { platform: 'aix', arch: 'ppc', musl: false }), undefined);
});

test('K1: Claude Code\'s status JSON, signed in, signed out, expired, unreadable', () => {
    assert.deepStrictEqual(readAuthStatus('claude', 0, '{"loggedIn": true, "email": "student@school.fr"}', false),
        { id: 'claude', state: 'signed-in', account: 'student@school.fr' });
    assert.deepStrictEqual(readAuthStatus('claude', 0, '{"loggedIn": true, "authMethod": "claudeai"}', false), { id: 'claude', state: 'signed-in' });
    assert.deepStrictEqual(readAuthStatus('claude', 0, '{"loggedIn": false, "authMethod": "none"}', false), { id: 'claude', state: 'signed-out' });
    assert.deepStrictEqual(readAuthStatus('claude', 0, '{"loggedIn": false}', true), { id: 'claude', state: 'expired' });
    assert.deepStrictEqual(readAuthStatus('claude', 1, 'unknown command', false), { id: 'claude', state: 'signed-out', unknown: true });
});

test('K1: Codex\'s status lines', () => {
    assert.deepStrictEqual(readAuthStatus('codex', 0, 'Logged in using ChatGPT\n', false), { id: 'codex', state: 'signed-in', account: 'ChatGPT' });
    assert.deepStrictEqual(readAuthStatus('codex', 1, 'Not logged in\n', true), { id: 'codex', state: 'expired' });
    assert.deepStrictEqual(readAuthStatus('codex', null, '', false), { id: 'codex', state: 'signed-out', unknown: true });
});

test('K1: the login page, to open again', () => {
    assert.strictEqual(loginUrl('Opening browser…\nIf it did not open, visit: https://claude.ai/oauth/authorize?code=abc&x=1\n'),
        'https://claude.ai/oauth/authorize?code=abc&x=1');
    assert.strictEqual(loginUrl('Starting local login server'), undefined);
});

test('K1 (frame 68): each row in two or three words and one button, the rest on hover', () => {
    const installed = { installed: true, supported: true };
    const not = agentRow('claude', { installed: false, supported: true });
    assert.deepStrictEqual([not.line, not.button?.label], ['not installed', 'Install']);
    assert.match(not.hover, /about 190 MB/);
    assert.match(not.hover, /The power token stops mistakes, not programs/);
    assert.deepStrictEqual([agentRow('claude', installed, { id: 'claude', state: 'signed-out' }).button?.label], ['Sign in']);
    const waiting = agentRow('claude', installed, { id: 'claude', state: 'waiting' });
    assert.deepStrictEqual([waiting.line, waiting.button?.label, waiting.button?.action], ['waiting for your browser…', 'Cancel', 'cancel']);
    const signed = agentRow('claude', installed, { id: 'claude', state: 'signed-in', account: 'student@school.fr' });
    assert.deepStrictEqual([signed.line, signed.button], ['signed in as student@school.fr', undefined]);
    const expired = agentRow('codex', installed, { id: 'codex', state: 'expired' });
    assert.deepStrictEqual([expired.line, expired.button?.label], ['login expired', 'Sign in again']);
    assert.strictEqual(agentRow('codex', { installed: false, supported: false }).button, undefined);
    assert.strictEqual(agentRow('codex', { installed: false, supported: true, installing: true }).line, 'installing…');
});

test('K1: a message to an agent nobody signed in to points at Sign in', () => {
    assert.match(signInFirst('claude', 'signed-out'), /Sign in to Claude Code first/);
    assert.match(signInFirst('codex', 'expired'), /login has expired/);
});
