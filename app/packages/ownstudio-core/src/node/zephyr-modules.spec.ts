// SPDX-License-Identifier: LGPL-2.1-only
// #107: a module of PlatformIO's Zephyr store left half installed is recognised in a build's output and repaired.
import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { damagedModule, repairModule } from './zephyr-modules.js';

/** A PlatformIO folder with one Zephyr framework whose store holds two modules. */
function platformio(): { dir: string; store: string } {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ownstudio-pio-'));
    const store = path.join(dir, 'packages', 'framework-zephyr@3.40000.0', '_pio');
    for (const module of ['thingset-zephyr-sdk', 'hal_stm32']) {
        fs.mkdirSync(path.join(store, module, 'zephyr'), { recursive: true });
        fs.writeFileSync(path.join(store, module, 'zephyr', 'module.yml'), 'name: x\n');
    }
    fs.writeFileSync(path.join(store, 'state.json'), JSON.stringify({ 'hal_stm32': 'aaa', 'thingset-zephyr-sdk': 'bbb' }, undefined, 2));
    return { dir, store };
}

test('#107: the clone cut off on 2026-12-12 00:50 (PlatformIO wraps its long lines)', () => {
    const { dir, store } = platformio();
    const lines = [
        'Installing `thingset-zephyr-sdk` project',
        `Cloning into '${store}/`,
        "thingset-zephyr-sdk'...",
        'fatal: --stdin requires a git repository',
        'fatal: fetch-pack: invalid index-pack output',
        'Error: Failed to clone project from `https://github.com/thingset/thingset-zephyr-sdk.',
        'git`!',
        'Failed to install the `thingset-zephyr-sdk` project!',
    ];
    assert.deepEqual(damagedModule(lines, dir), { store, module: 'thingset-zephyr-sdk' });
});

test('#107: the folder taken away during the clone on 2026-12-12 12:06', () => {
    const { dir, store } = platformio();
    const lines = [
        'Installing `thingset-zephyr-sdk` project',
        `error: could not lock config file ${store}/thingset-zephyr-sdk/.git/config: No such file or directory`,
        "fatal: could not set 'core.repositoryformatversion' to '0'",
        'Failed to install the `thingset-zephyr-sdk` project!',
    ];
    assert.deepEqual(damagedModule(lines, dir), { store, module: 'thingset-zephyr-sdk' });
});

test('#107: the unreadable module of 2026-12-03, and a store found from state.json when no path is given', () => {
    const { dir, store } = platformio();
    assert.deepEqual(damagedModule([`PermissionError: [Errno 13] Permission denied: '${store}/hal_stm32/zephyr/module.yml'`], dir),
        { store, module: 'hal_stm32' });
    assert.deepEqual(damagedModule(['Failed to install the `hal_stm32` project!'], dir), { store, module: 'hal_stm32' });
});

test('#107: an ordinary build failure is not a damaged store', () => {
    const { dir } = platformio();
    assert.equal(damagedModule(['src/main.cpp:12:5: error: expected \';\' before \'}\' token', '*** [.pio/build/USB/src/main.cpp.o] Error 1'], dir), undefined);
    assert.equal(damagedModule(['Failed to install the `not-in-any-store` project!'], dir), undefined);
});

test('#107: Repair moves the module aside, even unreadable, removes its line, and touches nothing else', async () => {
    const { store } = platformio();
    fs.chmodSync(path.join(store, 'thingset-zephyr-sdk'), 0o200);       // d-w------- as on 2026-12-03
    const done = await repairModule({ store, module: 'thingset-zephyr-sdk' });
    assert.equal(done.length, 2);
    assert.ok(!fs.existsSync(path.join(store, 'thingset-zephyr-sdk')));
    const aside = fs.readdirSync(store).filter(n => n.startsWith('.damaged-thingset-zephyr-sdk-'));
    assert.equal(aside.length, 1);
    fs.chmodSync(path.join(store, aside[0]), 0o700);
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(store, 'state.json'), 'utf8')), { 'hal_stm32': 'aaa' });
    assert.ok(fs.existsSync(path.join(store, 'hal_stm32', 'zephyr', 'module.yml')));
    assert.deepEqual(await repairModule({ store, module: 'thingset-zephyr-sdk' }), [], 'twice: nothing left to do');
});

test('#107: Repair refuses what is not a module of a store', async () => {
    const { store } = platformio();
    await assert.rejects(repairModule({ store, module: '../packages' }));
    await assert.rejects(repairModule({ store: path.dirname(store), module: 'hal_stm32' }));
    await assert.rejects(repairModule({ store, module: '.' }));
});
