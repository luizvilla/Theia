// SPDX-License-Identifier: LGPL-2.1-only
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { libraryChip, libraryPinHover, settingsSections } from './setup-settings.js';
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
