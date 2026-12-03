// SPDX-License-Identifier: LGPL-2.1-only
// F2 / #67: telling OwnStudio's own plant write and a checkout from a PulsimGui save.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { SetupServiceImpl } from './setup-service.js';

const PLANT = 'ownstudio/plant/twist_buck.pulsim';

/** run() stands for plant_values write: the canvas writes the plant with its own resistance. */
class Service extends SetupServiceImpl {
    canvasOhm = 10;
    protected override run(module: string, args: string[]): Promise<unknown> {
        assert.equal(module, 'ownstudio_lab.plant_values');
        fs.writeFileSync(path.join(args[1], PLANT), plant(this.canvasOhm));
        return Promise.resolve({ plant: PLANT });
    }
    canvasSaved(folder: string): Promise<void> {
        return this.writePlant(folder);
    }
}

const plant = (ohm: number) => JSON.stringify({ Rload: ohm }) + '\n';
const git = (folder: string, ...args: string[]) => execFileSync('git', ['-C', folder, '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...args]).toString();

function setup(): string {
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'plant-sync-'));
    fs.mkdirSync(path.join(folder, 'ownstudio/plant'), { recursive: true });
    fs.writeFileSync(path.join(folder, 'ownstudio/setup.yaml'), `plant: ${PLANT}\n`);
    fs.writeFileSync(path.join(folder, PLANT), plant(10));
    git(folder, 'init', '-q');
    git(folder, 'add', '-A');
    git(folder, 'commit', '-qm', 'setup');
    return folder;
}

test('a PulsimGui save back to the committed value is still a save, while its dot is pending', async () => {
    const folder = setup(), service = new Service();
    // PulsimGui saves 12 Ω; the canvas takes it and writes the plant itself (its dot is not committed yet).
    fs.writeFileSync(path.join(folder, PLANT), plant(12));
    assert.equal(await service.isOwnPlantWrite(folder), false);
    service.canvasOhm = 12;
    await service.canvasSaved(folder);
    assert.equal(await service.isOwnPlantWrite(folder), true);
    // PulsimGui saves 10 Ω again: the same content as HEAD, but HEAD has not moved: it is the user's save.
    fs.writeFileSync(path.join(folder, PLANT), plant(10));
    assert.equal(await service.isOwnPlantWrite(folder), false);
});

test('a checkout that brings the plant as its commit has it is not a PulsimGui save (#67)', async () => {
    const folder = setup(), service = new Service();
    service.canvasOhm = 12;
    await service.canvasSaved(folder);
    git(folder, 'commit', '-qam', 'canvas: 12 ohm');
    git(folder, 'checkout', '-q', 'HEAD~1');            // a restore: HEAD moved, the file is as that commit has it
    assert.equal(await service.isOwnPlantWrite(folder), true);
});

test('after a start with no write of its own, a plant as HEAD has it is a checkout', async () => {
    const folder = setup();
    assert.equal(await new Service().isOwnPlantWrite(folder), true);
    fs.writeFileSync(path.join(folder, PLANT), plant(15));
    assert.equal(await new Service().isOwnPlantWrite(folder), false);
});
