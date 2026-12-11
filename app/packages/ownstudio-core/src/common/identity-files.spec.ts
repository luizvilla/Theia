// SPDX-License-Identifier: LGPL-2.1-only
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { identityFile } from './identity-files.js';

const ROOT = '/home/u/setups/buck';

test('W14: a change in the setup\'s src/ reads the identity again', () => {
    assert.equal(identityFile(`${ROOT}/src/main.cpp`, ROOT), true);
    assert.equal(identityFile(`${ROOT}/src/data_objects.yaml`, ROOT), true);
    assert.equal(identityFile(`${ROOT}/firmware/app.bin`, ROOT), true);
});

test('PlatformIO\'s own src/ folders and files outside the setup do not', () => {
    assert.equal(identityFile(`${ROOT}/.pio/build/USB/src/main.o`, ROOT), false);
    assert.equal(identityFile(`${ROOT}/.pio/libdeps/USB/control_library/src/pid.cpp`, ROOT), false);
    assert.equal(identityFile(`${ROOT}/ownstudio/setup.yaml`, ROOT), false);
    assert.equal(identityFile('/home/u/setups/other/src/main.cpp', ROOT), false);
    assert.equal(identityFile(`${ROOT}/src/main.cpp`, undefined), false);
});
