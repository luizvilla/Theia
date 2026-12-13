#!/usr/bin/env node
// SPDX-License-Identifier: LGPL-2.1-only
// #107: a PlatformIO whose Zephyr module store holds a half-installed module. While the fake store's state.json
// (OWNSTUDIO_TEST_PIO_STORE: a `_pio` folder made by repair-107-test.mjs, never PlatformIO's own) still names
// thingset-zephyr-sdk, a build fails as on 2026-12-12 12:06; once it is gone (Repair), it installs it and builds
// as fake-pio.mjs does. The code index (compiledb) and clean pass.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';

const store = process.env.OWNSTUDIO_TEST_PIO_STORE;
const module = 'thingset-zephyr-sdk';
const state = store && existsSync(path.join(store, 'state.json')) ? JSON.parse(readFileSync(path.join(store, 'state.json'), 'utf8')) : {};
if (store && !process.argv.includes('compiledb') && !process.argv.includes('clean')) {
    if (module in state) {
        console.log('Processing USB (platform: ststm32; board: spin; framework: zephyr)');
        console.log(`Installing \`${module}\` project`);
        console.log(`error: could not lock config file ${store}/${module}/.git/config: No such file or directory`);
        console.log("fatal: could not set 'core.repositoryformatversion' to '0'");
        console.log(`Failed to install the \`${module}\` project!`);
        process.exit(1);
    }
    console.log(`Installing \`${module}\` project`);
    mkdirSync(path.join(store, module), { recursive: true });
    writeFileSync(path.join(store, 'state.json'), JSON.stringify({ ...state, [module]: 'e57447b' }, undefined, 2));
}
await import(path.join(path.dirname(fileURLToPath(import.meta.url)), 'fake-pio.mjs'));
