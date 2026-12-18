// SPDX-License-Identifier: LGPL-2.1-only
// F5 (Q177): tools OwnStudio ships next to the app (clangd), put on the PATH of the backend
// before any extension host starts, so the clangd extension finds its server and never offers
// to download one. scripts/download-clangd.sh fills the folder; the installer (#5) bundles it.
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

/** Where the shipped tools are: OWNSTUDIO_TOOLS, or tools/ beside the Electron app. */
export function bundledToolsDir(env: NodeJS.ProcessEnv = process.env): string | undefined {
    return toolsDirCandidates(env).find(dir => fs.existsSync(dir));
}

function toolsDirCandidates(env: NodeJS.ProcessEnv): string[] {
    const main = process.argv.find(a => /[\\/]lib[\\/]backend[\\/]main\.js$/.test(a));
    return [
        env.OWNSTUDIO_TOOLS,
        main && path.resolve(path.dirname(main), '..', '..', 'tools'),
        path.resolve(process.cwd(), 'tools'),
    ].filter((dir): dir is string => !!dir);
}

/** #54: the Python scripts/download-python.sh puts in a tools folder, with Pulsim, PulsimGui and ownstudio_lab. */
export function shippedPython(tools: string): string {
    return process.platform === 'win32'
        ? path.join(tools, 'python', 'python.exe') : path.join(tools, 'python', 'bin', 'python3');
}

/**
 * Windows rush: PlatformIO as the build runs it, as a command and its first arguments. OWNSTUDIO_PIO when set; on
 * Windows, `python -m platformio` with the shipped Python (requirements-windows.lock), since a Windows user has no
 * PlatformIO (its pio.exe cannot serve: pip writes the Python's install-time path into it); else pio on the PATH.
 */
export function pioCommand(env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform): string[] {
    if (env.OWNSTUDIO_PIO) {
        return [env.OWNSTUDIO_PIO];
    }
    if (platform === 'win32' && !env.OWNSTUDIO_PYTHON) {
        const python = toolsDirCandidates(env).map(tools => path.join(tools, 'python', 'python.exe'))
            .find(file => fs.existsSync(file) && fs.existsSync(path.join(path.dirname(file), 'Lib', 'site-packages', 'platformio')));
        if (python) {
            return [python, '-m', 'platformio'];
        }
    }
    return ['pio'];
}

/**
 * #54 (Q233): the Python the four services (board, procedure, setup, build) and the agents' commands run.
 * OWNSTUDIO_PYTHON when a developer sets it; else the one OwnStudio ships. Never the machine's python3: a missing
 * shipped Python gives the place it should be, so the error names it.
 */
export function ownstudioPython(env: NodeJS.ProcessEnv = process.env): string {
    if (env.OWNSTUDIO_PYTHON) {
        return env.OWNSTUDIO_PYTHON;
    }
    const pythons = toolsDirCandidates(env).map(shippedPython);
    return pythons.find(python => fs.existsSync(python)) ?? pythons[0] ?? shippedPython(path.resolve('tools'));
}

/**
 * #65: the two commands AGENTS.md names, for the shells of the user's agents: the simulator, which takes no
 * target and so cannot name the board, and the Python OwnStudio uses, for the Design sheets.
 */
export function writeAgentCommands(dir: string, python: string, pythonPath = process.env.PYTHONPATH): void {
    fs.mkdirSync(dir, { recursive: true });
    const quote = (text: string) => `'${text.replaceAll("'", `'\\''`)}'`;
    const head = '#!/bin/sh\n# Written by OwnStudio at start, for the shells of AI agents.\n'
        + (pythonPath ? `export PYTHONPATH=${quote(pythonPath)}\n` : '');
    const write = (name: string, body: string) => {
        const file = path.join(dir, name);
        fs.writeFileSync(file, head + body, { mode: 0o755 });
        fs.chmodSync(file, 0o755);
    };
    write('ownstudio-python', `exec ${quote(python)} "$@"\n`);
    write('ownstudio-simulate', '# The setup\'s default capture on the simulator, in the current folder. Takes no arguments.\n'
        + '[ $# -eq 0 ] || { echo "ownstudio-simulate takes no arguments; run it in the setup\'s folder." >&2; exit 2; }\n'
        + `exec ${quote(python)} -m ownstudio_lab.procedure . default-capture --target simulator\n`);
    // K3 (Q363, Q366): OwnStudio's tools, through the open window (ownstudio_lab.agent_tools); flash and run answer
    // "ask the person to press Run" outside an AI takeover.
    for (const tool of AGENT_TOOLS) {
        write(`ownstudio-${tool}`, `exec ${quote(python)} -m ownstudio_lab.agent_tools ${tool} "$@"\n`);
    }
}

/** K3: the tools the agents get besides ownstudio-simulate and ownstudio-python. */
export const AGENT_TOOLS = ['build', 'record', 'point', 'flash', 'run', 'timing'] as const;

/** Writes them and puts them on PATH; not on Windows, where agents have no sandboxed shell. */
export function addAgentCommandsToPath(env: NodeJS.ProcessEnv = process.env): void {
    if (process.platform === 'win32') {
        return;
    }
    const dir = path.join(env.OWNSTUDIO_HOME || path.join(os.homedir(), 'OwnStudio'), '.agents', 'bin');
    try {
        writeAgentCommands(dir, ownstudioPython(env), env.PYTHONPATH);
        const current = (env.PATH ?? '').split(path.delimiter);
        if (!current.includes(dir)) {
            env.PATH = [dir, ...current].filter(Boolean).join(path.delimiter);
        }
    } catch (error) {
        console.error('the agents\' commands could not be written', error);
    }
}

/** Prepends each shipped tool's bin/ folder, and PlatformIO's ARM toolchain, to PATH, once. Returns what was added. */
export function addBundledToolsToPath(env: NodeJS.ProcessEnv = process.env): string[] {
    const dir = bundledToolsDir();
    const bins = [
        // #54: not the shipped Python, which the services call by its path: the user's python3 stays theirs.
        ...(dir ? fs.readdirSync(dir).filter(name => name !== 'python').map(name => path.join(dir, name, 'bin')) : []),
        // clangd's --query-driver reads the ARM toolchain's own headers through its compiler.
        path.join(env.PLATFORMIO_CORE_DIR ?? path.join(os.homedir(), '.platformio'), 'packages', 'toolchain-gccarmnoneeabi', 'bin'),
    ].filter(bin => fs.existsSync(bin));
    const current = (env.PATH ?? '').split(path.delimiter);
    const added = bins.filter(bin => !current.includes(bin));
    if (added.length) {
        env.PATH = [...added, ...current].filter(Boolean).join(path.delimiter);
    }
    return added;
}
