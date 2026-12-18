// SPDX-License-Identifier: LGPL-2.1-only
// Plan U10: a fake PlatformIO build and a fake mcumgr upload both stream progress.
import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { BuildClient, BuildEvent } from '../common/build-protocol.js';
import { BuildServiceImpl, byteProgress, setupBuildIdentity } from './build-service.js';

class TestBuildService extends BuildServiceImpl {
    constructor(protected readonly fakePio: string, protected readonly fakePython: string) { super(); }
    protected override get pio(): string { return this.fakePio; }
    protected override get python(): string { return this.fakePython; }
}

function executable(folder: string, name: string, source: string): string {
    const file = path.join(folder, name);
    fs.writeFileSync(file, `#!/usr/bin/env node\n${source}`);
    fs.chmodSync(file, 0o755);
    return file;
}

function fixture(): { folder: string; pio: string; python: string } {
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'ownstudio-build-'));
    fs.mkdirSync(path.join(folder, 'src'));
    fs.mkdirSync(path.join(folder, 'ownstudio'));
    fs.mkdirSync(path.join(folder, 'zephyr'));
    fs.writeFileSync(path.join(folder, 'platformio.ini'), '[platformio]\ndefault_envs = USB\n');
    fs.writeFileSync(path.join(folder, 'src', 'main.cpp'), 'void setup() {}\n');
    fs.writeFileSync(path.join(folder, 'ownstudio', 'setup.yaml'), 'name: Fake\nboard: twist\n');
    fs.writeFileSync(path.join(folder, 'zephyr', 'CMakeLists.txt'), 'set(BOARD spin@1_2_0)\nset(SHIELD twist_v1_4_1)\n');
    execFileSync('git', ['init', '-q', folder]);
    execFileSync('git', ['-C', folder, 'add', '.']);
    execFileSync('git', ['-C', folder, '-c', 'user.name=Test', '-c', 'user.email=test@example.test', 'commit', '-qm', 'fixture']);
    const pio = executable(folder, 'fake-pio.cjs', `
const fs = require('fs');
if (process.argv.includes('clean')) { fs.rmSync('.pio/build', { recursive: true, force: true }); console.log('Removed build'); }
else { console.log('Processing USB'); console.log('Compiling src/main.cpp.o'); console.log('Linking firmware.elf');
  const cmake = fs.readFileSync('zephyr/CMakeLists.txt', 'utf8'); fs.writeFileSync('zephyr/CMakeLists.txt', cmake.replace('twist_v1_4_1', 'twist_v1_4_2'));
  fs.mkdirSync('.pio/build/USB', { recursive: true }); fs.writeFileSync('.pio/build/USB/firmware.mcuboot.bin', Buffer.alloc(64, 7)); }
`);
    const python = executable(folder, 'fake-python.cjs', `
console.log('Board FAKE (MCUBOOT)');
console.log('Uploading 32 / 64 bytes');
console.log('Uploading 64 / 64 bytes');
console.log('Done: board FAKE runs TWIST_V1_4_2');
`);
    return { folder, pio, python };
}

test('byte progress accepts mcumgr byte and KiB formats', () => {
    assert.deepEqual(byteProgress('Uploading 32 / 64 bytes'), { current: 32, total: 64 });
    assert.deepEqual(byteProgress('1.5 KiB / 2.0 KiB'), { current: 1536, total: 2048 });
    assert.equal(byteProgress('Restarting the board'), undefined);
});

test('a fake build and flash stream progress and carry a stable source identity', async () => {
    const { folder, pio, python } = fixture();
    const service = new TestBuildService(pio, python);
    const events: BuildEvent[] = [];
    service.setClient({ onBuildEvent: event => events.push(event) } satisfies BuildClient);

    const before = await setupBuildIdentity(folder);
    const built = await service.build(folder);
    assert.equal(built.bytes, 64);
    assert.equal(built.identity.source_hash, before.source_hash);
    assert.equal(built.identity.dirty, false);
    assert.ok(fs.existsSync(built.manifest));
    assert.equal((await service.lastBuild(folder))?.identity.source_hash, built.identity.source_hash);
    assert.ok(events.some(event => event.phase === 'build' && event.text.includes('Compiling')));
    assert.match(fs.readFileSync(path.join(folder, 'zephyr', 'CMakeLists.txt'), 'utf8'), /twist_v1_4_1/);
    assert.equal(execFileSync('git', ['-C', folder, 'status', '--porcelain', '--untracked-files=no']).toString(), '');

    const flashed = await service.upload(folder);
    assert.equal(flashed.identity.source_hash, built.identity.source_hash);
    assert.deepEqual(events.filter(event => event.phase === 'flash' && event.current !== undefined)
        .map(event => [event.current, event.total]), [[32, 64], [64, 64], [64, 64]]);

    fs.appendFileSync(path.join(folder, 'src', 'main.cpp'), '// edit\n');
    const edited = await setupBuildIdentity(folder);
    assert.equal(edited.dirty, true);
    assert.notEqual(edited.source_hash, before.source_hash);

    await service.clean(folder);
    assert.equal(await service.lastBuild(folder), undefined);
    assert.deepEqual(fs.readdirSync(path.join(folder, '.pio', 'ownstudio')).sort(), ['build_identity.h', 'build_identity.py'], 'only what clangd reads stays');
});

test('the identity header gives the firmware its identity macros for ThingSet (E21, U11)', async () => {
    const { buildIdentityHeader } = await import('./build-service.js');
    const header = buildIdentityHeader({ commit: 'c2f17421be7dfa4ac2f17421be7dfa4ac2f17421', dirty: false, source_hash: 'c2f17421be7dfa4a' });
    assert.match(header, /#define BUILD_COMMIT "c2f17421be7dfa4ac2f17421be7dfa4ac2f17421"/);
    assert.match(header, /#define BUILD_DIRTY false/);
    assert.match(header, /#define BUILD_SOURCE_HASH "c2f17421be7dfa4a"/);
    assert.match(header, /ownstudio_build_identity\[\] = "\{\\"commit\\":/);
});

test('F19: Core files rewritten by PlatformIO do not change the source identity', async () => {
    const { folder } = fixture();
    const cmake = path.join(folder, 'zephyr', 'CMakeLists.txt');
    const before = await setupBuildIdentity(folder);
    // what a build or the code index leaves behind when it is stopped before Core's files are put back
    fs.writeFileSync(cmake, fs.readFileSync(cmake, 'utf8').replace('twist_v1_4_1', 'twist_v1_4_2'));
    assert.equal((await setupBuildIdentity(folder)).source_hash, before.source_hash);
    fs.mkdirSync(path.join(folder, 'zephyr', 'boards', 'owntech', 'spin'), { recursive: true });
    const dts = path.join(folder, 'zephyr', 'boards', 'owntech', 'spin', 'spin.dts');
    fs.writeFileSync(dts, 'chosen { zephyr,console = &lpuart1; };\n');
    const withDts = await setupBuildIdentity(folder);
    fs.writeFileSync(dts, 'chosen { zephyr,console = &cdc_acm_uart0; };\n');
    assert.equal((await setupBuildIdentity(folder)).source_hash, withDts.source_hash);
    // a real edit of the same file still counts
    fs.appendFileSync(cmake, 'add_compile_definitions(EXTRA)\n');
    assert.notEqual((await setupBuildIdentity(folder)).source_hash, before.source_hash);
});

test('#58: the second build finds CMakeLists.txt as PlatformIO left it, time included, and git never sees it', async () => {
    const { folder, python } = fixture();
    const seen = path.join(folder, '.pio', 'seen');
    // Like Core's pre-script: rewrites the file only when it differs, and says what it found.
    const pio = executable(folder, 'picky-pio.cjs', `
const fs = require('fs');
const f = 'zephyr/CMakeLists.txt', text = fs.readFileSync(f, 'utf8'), next = text.replace('twist_v1_4_1', 'twist_v1_4_2');
if (next !== text) { fs.writeFileSync(f, next); }
fs.mkdirSync('.pio/build/USB', { recursive: true }); fs.writeFileSync('.pio/build/USB/firmware.mcuboot.bin', Buffer.alloc(64, 7));
fs.appendFileSync('.pio/seen', (next !== text) + ' ' + fs.statSync(f).mtimeMs + ' ' + process.env.PLATFORMIO_BUILD_FLAGS + ' ' + process.env.PLATFORMIO_EXTRA_SCRIPTS + '\\n');
`);
    class NoIndex extends TestBuildService { override async refreshCodeTools(): Promise<'fresh'> { return 'fresh'; } }
    const service = new NoIndex(pio, python);
    service.setClient({ onBuildEvent: () => undefined } as BuildClient);
    const status = () => execFileSync('git', ['-C', folder, 'status', '--porcelain', 'zephyr'], { encoding: 'utf8' });
    const lines = () => fs.readFileSync(seen, 'utf8').trim().split('\n').map(l => l.split(' '));
    await service.build(folder);
    assert.equal(status(), '');
    await new Promise(r => setTimeout(r, 30));
    fs.appendFileSync(path.join(folder, 'src', 'main.cpp'), '// changed\n');
    await service.build(folder);
    assert.equal(status(), '');
    const [first, second] = lines();
    assert.deepEqual([first[0], second[0]], ['true', 'false'], 'rewritten once only');
    assert.ok(Math.abs(Number(first[1]) - Number(second[1])) < 1, 'its time does not move, so CMake does not configure again');
    assert.deepEqual(first.slice(2), second.slice(2), 'the settings PlatformIO hashes do not depend on the build');
    // Another Core version of the file: PlatformIO's kept version of the old one is not used.
    fs.appendFileSync(path.join(folder, 'zephyr', 'CMakeLists.txt'), '# newer Core\n');
    await service.build(folder);
    assert.equal(lines()[2][0], 'true');
    assert.match(fs.readFileSync(path.join(folder, 'zephyr', 'CMakeLists.txt'), 'utf8'), /twist_v1_4_1[^]*newer Core/);
});

test('#58: the identity script puts the header into the files that carry the identity, as a dependency', async () => {
    const { IDENTITY_SCRIPT } = await import('./build-service.js');
    assert.match(IDENTITY_SCRIPT, /env\.Depends\(built, header\)/);
    assert.match(IDENTITY_SCRIPT, /"main\.cpp"/);
    for (const macro of ['BUILD_SOURCE_HASH', 'BUILD_COMMIT', 'BUILD_DIRTY']) { assert.ok(IDENTITY_SCRIPT.includes(macro)); }
});

test('#107: a build waits while the code index installs into PlatformIO\'s store, then stops it with all it started', async () => {
    const { folder, python } = fixture();
    // The index: installs for 1.5 s (a child like git's clone beside it), then compiles for long.
    // The build: notes whether the install was over when it started.
    const pio = executable(folder, 'installing-pio.cjs', `
const fs = require('fs'), { spawn } = require('child_process');
if (process.argv.includes('compiledb')) {
  const clone = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { stdio: 'ignore' });
  fs.mkdirSync('.pio', { recursive: true }); fs.writeFileSync('.pio/clone-pid', String(clone.pid));
  console.log('Installing \`thingset-zephyr-sdk\` project');
  console.log("Cloning into '/somewhere/_pio/thingset-zephyr-sdk'...");
  setTimeout(() => { fs.writeFileSync('.pio/installed', 'yes'); console.log('Building compilation database compile_commands.json'); }, 1500);
  setTimeout(() => {}, 60000);
} else {
  fs.mkdirSync('.pio/build/USB', { recursive: true });
  fs.writeFileSync('.pio/build-saw', fs.existsSync('.pio/installed') ? 'installed' : 'half installed');
  fs.writeFileSync('.pio/build/USB/firmware.mcuboot.bin', Buffer.alloc(64, 7));
}
`);
    const service = new TestBuildService(pio, python);
    const events: BuildEvent[] = [];
    service.setClient({ onBuildEvent: (e: BuildEvent) => events.push(e) } as BuildClient);
    assert.equal(await service.refreshCodeTools(folder), 'started');
    await new Promise(r => setTimeout(r, 400));
    await service.build(folder);
    assert.equal(fs.readFileSync(path.join(folder, '.pio', 'build-saw'), 'utf8'), 'installed');
    assert.ok(events.some(e => /Waiting for PlatformIO to finish installing/.test(e.text)));
    const clone = Number(fs.readFileSync(path.join(folder, '.pio', 'clone-pid'), 'utf8'));
    await new Promise(r => setTimeout(r, 300));
    assert.throws(() => process.kill(clone, 0), 'the index\'s own child is stopped with it');
    // the build started the index again after it: stopped here, as the next build would
    await (service as unknown as { stopCodeTools(): Promise<void> }).stopCodeTools();
});

test('#107: a build failing on a half-installed module says so; Repair mends the store', async () => {
    const { folder, python } = fixture();
    const store = path.join(folder, 'pio-home', 'packages', 'framework-zephyr@3.40000.0', '_pio');
    fs.mkdirSync(path.join(store, 'thingset-zephyr-sdk'), { recursive: true });
    fs.writeFileSync(path.join(store, 'state.json'), JSON.stringify({ 'thingset-zephyr-sdk': 'e574', 'hal_stm32': '2e58' }));
    const pio = executable(folder, 'damaged-pio.cjs', `
console.log('Installing \`thingset-zephyr-sdk\` project');
console.log("error: could not lock config file ${store}/thingset-zephyr-sdk/.git/config: No such file or directory");
console.log('Failed to install the \`thingset-zephyr-sdk\` project!');
process.exit(1);
`);
    class NoIndex extends TestBuildService { override async refreshCodeTools(): Promise<'fresh'> { return 'fresh'; } }
    const service = new NoIndex(pio, python);
    service.setClient({ onBuildEvent: () => undefined } as BuildClient);
    const { DAMAGED_MODULES } = await import('../common/build-protocol.js');
    await assert.rejects(service.build(folder), (error: Error) => error.message.startsWith(DAMAGED_MODULES) && /thingset-zephyr-sdk/.test(error.message));
    const done = await service.repairModules(folder);
    assert.equal(done.length, 2);
    assert.ok(!fs.existsSync(path.join(store, 'thingset-zephyr-sdk')));
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(store, 'state.json'), 'utf8')), { 'hal_stm32': '2e58' });
    assert.deepEqual(await service.repairModules(folder), [], 'nothing left to repair');
});

test('#107: an ordinary build failure stays as it was, with nothing to repair', async () => {
    const { folder, python } = fixture();
    const pio = executable(folder, 'failing-pio.cjs', `console.log("src/main.cpp:1:1: error: expected ';'"); process.exit(1);`);
    class NoIndex extends TestBuildService { override async refreshCodeTools(): Promise<'fresh'> { return 'fresh'; } }
    const service = new NoIndex(pio, python);
    service.setClient({ onBuildEvent: () => undefined } as BuildClient);
    await assert.rejects(service.build(folder), /src\/main.cpp:1:1: error: expected/);
    assert.deepEqual(await service.repairModules(folder), []);
});

test('Windows rush: a failed build says its telling line, the MCUboot one first', async () => {
    const { failureLine } = await import('./build-service.js');
    assert.equal(failureLine(['scons noise', 'MCUboot: signed image 223656 B is 2472 B over the 221184 B MCUboot can swap in (...)', '*** [x] Error 1']),
        'MCUboot: signed image 223656 B is 2472 B over the 221184 B MCUboot can swap in (...)');
    assert.equal(failureLine(['src/main.cpp:12:5: error: expected a semicolon', 'src/main.cpp:20:1: error: other']),
        'src/main.cpp:12:5: error: expected a semicolon');
    assert.equal(failureLine(['nothing telling']), undefined);
});
