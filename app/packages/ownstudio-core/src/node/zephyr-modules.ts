// SPDX-License-Identifier: LGPL-2.1-only
/**
 * #107: PlatformIO keeps the Zephyr modules of every Core checkout in one store,
 * `<PlatformIO>/packages/framework-zephyr@…/_pio/`, with the installed version of each in `_pio/state.json`.
 * An install that is cut off (a process killed, a power cut) can leave a module folder half written while
 * `state.json` still names it: every later build then fails, in every setup, with a message about a file deep
 * in that store. These functions recognise that failure in a build's output and repair the store the way it
 * was repaired by hand on 2026-12-03: the module's folder moved aside, its line removed, so the next build
 * installs it afresh.
 */
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

export interface DamagedModule {
    /** The `_pio` folder of the store. */
    store: string;
    module: string;
}

const MODULE = '[A-Za-z0-9_.-]+';
const FAILURES: RegExp[] = [
    new RegExp(`Failed to install the \`(${MODULE})\` project`),
    new RegExp(`could not lock config file (\\S*/_pio)/(${MODULE})/`),
    new RegExp(`Permission denied:? '?(\\S*/_pio)/(${MODULE})/`),
];

/**
 * The damaged module a failed build names, if any. PlatformIO wraps its long lines, so the output is read
 * with the line breaks taken out as well as with them.
 */
export function damagedModule(lines: string[], platformioDir = defaultPlatformioDir()): DamagedModule | undefined {
    const text = lines.join('\n');
    const joined = lines.map(l => l.trim()).join('');
    let module: string | undefined;
    let store: string | undefined;
    for (const source of [text, joined]) {
        for (const failure of FAILURES) {
            const found = failure.exec(source);
            if (!found) { continue; }
            if (found.length === 3) {
                store ??= found[1];
                module ??= found[2];
            } else {
                module ??= found[1];
            }
        }
        // "Cloning into '<store>/_pio/<module>'": where the store is when the failure line does not say.
        const cloning = new RegExp(`Cloning into '(\\S*/_pio)/(${MODULE})'`).exec(source);
        if (cloning && (!module || cloning[2] === module)) {
            store ??= cloning[1];
            module ??= cloning[2];
        }
    }
    if (!module) {
        return undefined;
    }
    store ??= storesNaming(module, platformioDir)[0];
    return store ? { store, module } : undefined;
}

/** The `_pio` folders of every Zephyr framework PlatformIO holds whose `state.json` names the module. */
export function storesNaming(module: string, platformioDir = defaultPlatformioDir()): string[] {
    const packages = path.join(platformioDir, 'packages');
    let names: string[] = [];
    try {
        names = fs.readdirSync(packages).filter(n => n.startsWith('framework-zephyr'));
    } catch {
        return [];
    }
    return names.map(n => path.join(packages, n, '_pio')).filter(store => module in readState(store));
}

export function defaultPlatformioDir(): string {
    return process.env.PLATFORMIO_CORE_DIR || path.join(os.homedir(), '.platformio');
}

function readState(store: string): Record<string, unknown> {
    try {
        return JSON.parse(fs.readFileSync(path.join(store, 'state.json'), 'utf8'));
    } catch {
        return {};
    }
}

/**
 * Moves the module's folder aside (kept, renamed `.damaged-<module>-<time>`, since it may not even be readable)
 * and removes its line from `state.json`; nothing else in the store changes. Returns what was done.
 */
export async function repairModule(damaged: DamagedModule): Promise<string[]> {
    const { store, module } = damaged;
    if (!new RegExp(`^${MODULE}$`).test(module) || module.startsWith('.') || path.basename(store) !== '_pio') {
        throw new Error(`Not a PlatformIO module: ${store}/${module}`);
    }
    const done: string[] = [];
    const folder = path.join(store, module);
    if (fs.existsSync(folder)) {
        const aside = path.join(store, `.damaged-${module}-${new Date().toISOString().replace(/[:.]/g, '-')}`);
        await fs.promises.rename(folder, aside);
        done.push(`moved ${folder} to ${aside}`);
    }
    const stateFile = path.join(store, 'state.json');
    const state = readState(store);
    if (module in state) {
        delete state[module];
        await fs.promises.writeFile(stateFile, JSON.stringify(state, undefined, 2) + '\n');
        done.push(`removed ${module} from ${stateFile}`);
    }
    return done;
}

/** #107: lines that show PlatformIO installing packages or modules, then lines that show it compiling. */
export const INSTALLING = /Installing|Cloning into|upgrading to|Downloading|Unpacking|Tool Manager|Platform Manager|Library Manager|Package Manager/;
export const COMPILING = /Building in |Compiling |Building compilation database|Linking |Archiving /;
