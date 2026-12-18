// SPDX-License-Identifier: LGPL-2.1-only
import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { addBundledToolsToPath, ownstudioPython, pioCommand, shippedPython } from './bundled-tools.js';
import { codeToolsStale, writeClangdConfig } from './build-service.js';

test('F5: shipped tools and the ARM toolchain go on PATH, once, before what was there', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ownstudio-tools-'));
    fs.mkdirSync(path.join(root, 'tools', 'clangd', 'bin'), { recursive: true });
    fs.mkdirSync(path.join(root, 'pio', 'packages', 'toolchain-gccarmnoneeabi', 'bin'), { recursive: true });
    const before = process.env.OWNSTUDIO_TOOLS;
    process.env.OWNSTUDIO_TOOLS = path.join(root, 'tools');
    try {
        const env: NodeJS.ProcessEnv = { PATH: '/usr/bin', PLATFORMIO_CORE_DIR: path.join(root, 'pio') };
        const added = addBundledToolsToPath(env);
        assert.deepEqual(added, [path.join(root, 'tools', 'clangd', 'bin'), path.join(root, 'pio', 'packages', 'toolchain-gccarmnoneeabi', 'bin')]);
        assert.equal(env.PATH, [...added, '/usr/bin'].join(path.delimiter));
        assert.deepEqual(addBundledToolsToPath(env), [], 'a second call adds nothing');
    } finally {
        process.env.OWNSTUDIO_TOOLS = before;
        fs.rmSync(root, { recursive: true, force: true });
    }
});

test('#54: OwnStudio\'s Python is OWNSTUDIO_PYTHON, else the shipped one, never the machine\'s python3', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ownstudio-python-'));
    const tools = path.join(root, 'tools');
    const shipped = process.platform === 'win32'
        ? path.join(tools, 'python', 'python.exe') : path.join(tools, 'python', 'bin', 'python3');
    try {
        fs.mkdirSync(path.dirname(shipped), { recursive: true });
        fs.writeFileSync(shipped, '');
        assert.equal(ownstudioPython({ OWNSTUDIO_TOOLS: tools }), shipped, 'the shipped Python');
        assert.equal(ownstudioPython({ OWNSTUDIO_TOOLS: tools, OWNSTUDIO_PYTHON: '/dev/venv/bin/python' }), '/dev/venv/bin/python',
            'a developer\'s override wins');
        assert.equal(ownstudioPython({ OWNSTUDIO_TOOLS: tools, OWNSTUDIO_PYTHON: '' }), shipped, 'an empty override is no override');
        fs.rmSync(shipped);
        const missing = ownstudioPython({ OWNSTUDIO_TOOLS: tools });
        assert.notEqual(missing, 'python3', 'no fallback to the machine\'s python3');
        assert.equal(missing, shipped, 'the place it should be, so the error names it');
        assert.equal(shippedPython(tools), shipped);
    } finally {
        fs.rmSync(root, { recursive: true, force: true });
    }
});

test('#54: the shipped Python does not go on PATH: the user\'s python3 stays theirs', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ownstudio-tools-'));
    fs.mkdirSync(path.join(root, 'tools', 'clangd', 'bin'), { recursive: true });
    fs.mkdirSync(path.join(root, 'tools', 'python', 'bin'), { recursive: true });
    const before = process.env.OWNSTUDIO_TOOLS;
    process.env.OWNSTUDIO_TOOLS = path.join(root, 'tools');
    try {
        const env: NodeJS.ProcessEnv = { PATH: '/usr/bin', PLATFORMIO_CORE_DIR: path.join(root, 'pio') };
        assert.deepEqual(addBundledToolsToPath(env), [path.join(root, 'tools', 'clangd', 'bin')]);
    } finally {
        process.env.OWNSTUDIO_TOOLS = before;
        fs.rmSync(root, { recursive: true, force: true });
    }
});

test('F5: the compile database is stale when missing or older than a flag input, not after a code edit', () => {
    const setup = fs.mkdtempSync(path.join(os.tmpdir(), 'ownstudio-db-'));
    try {
        fs.mkdirSync(path.join(setup, 'src'));
        fs.writeFileSync(path.join(setup, 'platformio.ini'), '[env]\n');
        assert.equal(codeToolsStale(setup), true, 'missing');
        const database = path.join(setup, 'compile_commands.json');
        fs.writeFileSync(database, '[]');
        const now = Date.now() / 1000;
        fs.utimesSync(path.join(setup, 'platformio.ini'), now - 100, now - 100);
        fs.utimesSync(database, now - 50, now - 50);
        fs.writeFileSync(path.join(setup, 'src', 'control.cpp'), '// edited');
        assert.equal(codeToolsStale(setup), false, 'a code edit does not change the flags');
        fs.writeFileSync(path.join(setup, 'src', 'app.conf'), 'CONFIG_X=y\n');
        assert.equal(codeToolsStale(setup), true, 'app.conf changed after the database');
    } finally {
        fs.rmSync(setup, { recursive: true, force: true });
    }
});

test('F19: no red marks before the compile database exists; a user\'s own .clangd is left alone', async () => {
    const setup = fs.mkdtempSync(path.join(os.tmpdir(), 'ownstudio-clangd-'));
    try {
        fs.mkdirSync(path.join(setup, '.git', 'info'), { recursive: true });
        const config = path.join(setup, '.clangd');
        await writeClangdConfig(setup);
        assert.match(fs.readFileSync(config, 'utf8'), /Suppress: '\*'/, 'no database: diagnostics wait');
        fs.writeFileSync(path.join(setup, 'compile_commands.json'), '[]');
        await writeClangdConfig(setup);
        const ready = fs.readFileSync(config, 'utf8');
        assert.doesNotMatch(ready, /Suppress/, 'database ready: diagnostics shown');
        assert.match(ready, /CommentFormat: Doxygen/);
        fs.writeFileSync(config, 'Diagnostics:\n  UnusedIncludes: None\n');
        fs.rmSync(path.join(setup, 'compile_commands.json'));
        await writeClangdConfig(setup);
        assert.equal(fs.readFileSync(config, 'utf8'), 'Diagnostics:\n  UnusedIncludes: None\n');
    } finally {
        fs.rmSync(setup, { recursive: true, force: true });
    }
});

test('#65: the agents\' commands run OwnStudio\'s Python; the simulator one takes no target', async () => {
    const { writeAgentCommands } = await import('./bundled-tools.js');
    const { execFileSync, spawnSync } = await import('node:child_process');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ownstudio-commands-'));
    // A folder name with a quote must not end the shell's string.
    const fake = path.join(dir, "py'thon");
    fs.writeFileSync(fake, '#!/bin/sh\necho "$PYTHONPATH|$@"\n', { mode: 0o755 });
    writeAgentCommands(dir, fake, '/x/y');
    assert.equal(execFileSync(path.join(dir, 'ownstudio-simulate'), { encoding: 'utf8' }).trim(), '/x/y|-m ownstudio_lab.procedure . default-capture --target simulator');
    const refused = spawnSync(path.join(dir, 'ownstudio-simulate'), ['--target', 'board'], { encoding: 'utf8' });
    assert.equal(refused.status, 2);
    assert.match(refused.stderr, /takes no arguments/);
    assert.equal(execFileSync(path.join(dir, 'ownstudio-python'), ['a b'], { encoding: 'utf8' }).trim(), '/x/y|a b');
    // K3: OwnStudio's tools, each through ownstudio_lab.agent_tools.
    assert.equal(execFileSync(path.join(dir, 'ownstudio-point'), ['Firmware', 'Grey: another build.'], { encoding: 'utf8' }).trim(),
        '/x/y|-m ownstudio_lab.agent_tools point Firmware Grey: another build.');
    for (const tool of ['build', 'record', 'flash', 'run', 'timing']) {
        assert.equal(execFileSync(path.join(dir, `ownstudio-${tool}`), { encoding: 'utf8' }).trim(), `/x/y|-m ownstudio_lab.agent_tools ${tool}`);
    }
});

test('Windows rush: PlatformIO is OWNSTUDIO_PIO, else on Windows the shipped Python with -m platformio, else pio', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ownstudio-pio-'));
    const tools = path.join(root, 'tools');
    const python = path.join(tools, 'python', 'python.exe');
    fs.mkdirSync(path.join(tools, 'python', 'Lib', 'site-packages', 'platformio'), { recursive: true });
    fs.writeFileSync(python, '');
    try {
        assert.deepEqual(pioCommand({ OWNSTUDIO_PIO: '/x/pio', OWNSTUDIO_TOOLS: tools }, 'win32'), ['/x/pio']);
        assert.deepEqual(pioCommand({ OWNSTUDIO_TOOLS: tools }, 'win32'), [python, '-m', 'platformio']);
        assert.deepEqual(pioCommand({ OWNSTUDIO_TOOLS: tools }, 'linux'), ['pio'], 'Linux keeps the pio on the PATH');
        assert.deepEqual(pioCommand({ OWNSTUDIO_TOOLS: tools, OWNSTUDIO_PYTHON: '/dev/python' }, 'win32'), ['pio'],
            'a developer\'s own Python brings its own pio');
        assert.deepEqual(pioCommand({ OWNSTUDIO_TOOLS: path.join(root, 'none') }, 'win32'), ['pio']);
    } finally {
        fs.rmSync(root, { recursive: true, force: true });
    }
});

test('Windows rush: on Windows PlatformIO builds in a short folder outside the setup, one per setup', async () => {
    const { shortBuildDir } = await import('./build-service.js');
    assert.deepEqual(shortBuildDir('/home/x/OwnStudio/setups/a', 'linux', {}), {});
    const a = shortBuildDir('C:\\Users\\x\\OwnStudio\\setups\\a', 'win32', { LOCALAPPDATA: 'C:\\Users\\x\\AppData\\Local' }).PLATFORMIO_BUILD_DIR!;
    const b = shortBuildDir('C:\\Users\\x\\OwnStudio\\setups\\b', 'win32', { LOCALAPPDATA: 'C:\\Users\\x\\AppData\\Local' }).PLATFORMIO_BUILD_DIR!;
    assert.match(a, /OwnStudio.b.[0-9a-f]{10}$/);
    assert.ok(a.length < 50 && a !== b, `${a} / ${b}`);
    assert.deepEqual(shortBuildDir('C:\\s', 'win32', { PLATFORMIO_BUILD_DIR: 'D:\\mine' }), {}, 'a build folder set by hand stays');
});
