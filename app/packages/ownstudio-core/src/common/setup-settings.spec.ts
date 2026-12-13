// SPDX-License-Identifier: LGPL-2.1-only
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { libraryChip, libraryPinHover, proposalChip, settingsSections } from './setup-settings.js';
import type { LibraryRow } from './setup-protocol.js';

const row = (o: Partial<LibraryRow>): LibraryRow => ({
    name: 'control_library', url: 'https://github.com/owntech-foundation/control_library.git', line: '', enabled: true,
    recommended: true, offered: true, pin: 'a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2', branch: 'main', status: 'pinned', used_by: null, web: null, ...o,
});

test('the four sections of Setup settings, Libraries first', () => {
    assert.deepEqual(settingsSections.map(s => s.label), ['Libraries', 'Updates', 'Sharing', 'People']);
});

test('a chip only for what to notice: recommended when off, not pinned when used', () => {
    assert.equal(libraryChip(row({})), undefined);
    assert.deepEqual(libraryChip(row({ enabled: false, status: 'recommended', pin: null })), { kind: 'recommended', text: 'recommended' });
    assert.equal(libraryChip(row({ enabled: false, recommended: false, status: 'off', pin: null })), undefined);
    assert.deepEqual(libraryChip(row({ status: 'not pinned', pin: null })), { kind: 'unpinned', text: 'not pinned' });
});

test('the pin is a hover: short commit and branch', () => {
    assert.match(libraryPinHover(row({})), /^Kept at the version you built with: a1b2c3d, from main\n/);
    assert.match(libraryPinHover(row({ status: 'not pinned', pin: null })), /^Not pinned/);
});

test('L6, frame 31: an edited library says "your change", its pin hover says whether it is shared; the pull request is a chip', () => {
    const edited = { at: 'b'.repeat(40), origin: 'https://github.com/owntech-foundation/control_library.git', unpublished: true, dirty: false };
    assert.deepEqual(libraryChip(row({ status: 'edited', pin: 'b'.repeat(40), edited })), { kind: 'edited', text: 'your change ✎' });
    assert.match(libraryPinHover(row({ status: 'edited', pin: 'b'.repeat(40), edited })), /^Kept at the version you built with: bbbbbbb · edited here, not shared yet\n/);
    assert.match(libraryPinHover(row({ status: 'edited', pin: 'b'.repeat(40), edited: { ...edited, dirty: true } })), /Done editing keeps them/);
    assert.deepEqual(libraryChip(row({ fork: 'https://github.com/luizvilla/control_library.git' })), { kind: 'edited', text: 'your change, on your fork' });
    assert.equal(proposalChip(null), undefined);
    assert.deepEqual(proposalChip({ number: 3, url: 'u', state: 'open', merged: false }), { text: 'proposed · #3', tone: 'open' });
    assert.deepEqual(proposalChip({ number: 3, url: 'u', state: 'closed', merged: true }), { text: 'merged by OwnTech · #3', tone: 'merged' });
    assert.deepEqual(proposalChip({ number: 3, url: 'u', state: 'closed', merged: false }), { text: 'not taken · #3', tone: 'closed' });
});
