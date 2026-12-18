// SPDX-License-Identifier: LGPL-2.1-only
import { ChildProcess, spawn, execFile } from 'child_process';
import { createHash } from 'crypto';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { promisify } from 'util';
import { injectable } from '@theia/core/shared/inversify';
import {
    ansi, BuildClient, BuildIdentity, BuildPhase, BuildResult, BuildService, DAMAGED_MODULES, SerialCommand, onlyColours, stripAnsi
} from '../common/build-protocol.js';
import { COMPILING, DamagedModule, damagedModule, INSTALLING, repairModule } from './zephyr-modules.js';
import { ownstudioPython, pioCommand } from './bundled-tools.js';

const exec = promisify(execFile);
/** F5: the inputs that change compile flags; editing code does not. */
const FLAG_INPUTS = ['platformio.ini', 'west.yml', 'src/app.conf', 'src/app.overlay', 'src/app.ini'];

/**
 * F5: keeps a generated file out of the setup's timeline (event commits stage everything) without
 * touching a tracked file: the clone's own .git/info/exclude.
 */
export async function excludeFromTimeline(folder: string, name: string): Promise<void> {
    const exclude = path.join(folder, '.git', 'info', 'exclude');
    const text = await fs.promises.readFile(exclude, 'utf8').catch(() => '');
    if (!text.split('\n').some(line => line.trim() === `/${name}`)) {
        await fs.promises.mkdir(path.dirname(exclude), { recursive: true });
        await fs.promises.writeFile(exclude, `${text}${text && !text.endsWith('\n') ? '\n' : ''}/${name}\n`);
    }
}

const CLANGD_HEADER = '# Written by OwnStudio for its C++ code tools (clangd).\n';

/**
 * F5: the setup's clangd settings: Doxygen comments rendered in the hover. Never overwrites a user's own.
 * F19: until compile_commands.json exists clangd has no include paths and marks every line
 * red, so its diagnostics wait for the first index (about 2 min after a setup opens).
 */
export async function writeClangdConfig(folder: string): Promise<void> {
    const file = path.join(folder, '.clangd');
    const current = await fs.promises.readFile(file, 'utf8').catch(() => undefined);
    if (current === undefined || current.startsWith(CLANGD_HEADER)) {
        const waiting = !fs.existsSync(path.join(folder, 'compile_commands.json'));
        const wanted = CLANGD_HEADER + 'Documentation:\n  CommentFormat: Doxygen\n'
            + (waiting ? "# No compile database yet: diagnostics wait for the code index.\nDiagnostics:\n  Suppress: '*'\n" : '');
        if (wanted !== current) {
            await fs.promises.writeFile(file, wanted);
        }
    }
    await excludeFromTimeline(folder, '.clangd');
}

/** F5: compile_commands.json is missing or older than an input that changes the flags. */
export function codeToolsStale(folder: string): boolean {
    const database = path.join(folder, 'compile_commands.json');
    if (!fs.existsSync(database)) {
        return true;
    }
    const built = fs.statSync(database).mtimeMs;
    return FLAG_INPUTS.some(name => {
        const file = path.join(folder, name);
        return fs.existsSync(file) && fs.statSync(file).mtimeMs > built;
    });
}
const SOURCE_PATHS = ['src', 'platformio.ini', 'zephyr', 'owntech', 'libs'];

interface BuildManifest {
    image: string;
    sha256: string;
    bytes: number;
    build: BuildIdentity;
    shield: string;
    shield_version: string;
}

/** Identity of the inputs PlatformIO sees, independent of generated build files. */
export async function setupBuildIdentity(folder: string): Promise<BuildIdentity> {
    const git = async (args: string[]): Promise<string> => (await exec('git', ['-C', folder, ...args])).stdout.trim();
    const commit = await git(['rev-parse', 'HEAD']);
    const dirty = !!await git(['status', '--porcelain', '--untracked-files=all', '--', ...SOURCE_PATHS]);
    const files = (await git(['ls-files', '-co', '--exclude-standard', '--', ...SOURCE_PATHS])).split('\n').filter(Boolean).sort();
    const hash = createHash('sha256');
    for (const relative of files) {
        const file = path.join(folder, relative);
        const stat = await fs.promises.lstat(file).catch(() => undefined);
        if (!stat?.isFile()) {
            continue;
        }
        hash.update(relative.replaceAll(path.sep, '/'));
        hash.update('\0');
        const content = await fs.promises.readFile(file);
        const generated = GENERATED_CORE_LINES[relative.replaceAll(path.sep, '/')];
        hash.update(generated ? generated(content.toString('utf8')) : content);
        hash.update('\0');
    }
    return { commit, dirty, source_hash: hash.digest('hex').slice(0, 16) };
}

/**
 * F19: the lines PlatformIO writes into Core's own files during a build or the code
 * index, from platformio.ini (already hashed). Core's files are put back afterwards, but
 * not when the app quits in between, so the same sources had two hashes and a board running
 * them read as "firmware differs". The identity reads these files without those lines.
 */
const GENERATED_CORE_LINES: Record<string, (text: string) => string> = {
    'zephyr/CMakeLists.txt': text => text.split('\n').filter(line => !/^\s*set\((BOARD|SHIELD) /.test(line)).join('\n'),
    'zephyr/boards/owntech/spin/spin.dts': text => text.replace('zephyr,console = &cdc_acm_uart0;', 'zephyr,console = &lpuart1;'),
};

/** Turns the progress formats emitted by mcumgr into exact byte counts. */
export function byteProgress(text: string): { current: number; total: number } | undefined {
    const bytes = /(?:^|\s)(\d+)\s*\/\s*(\d+)\s*(?:bytes?|B)(?:\s|$)/i.exec(text);
    if (bytes) {
        return { current: Number(bytes[1]), total: Number(bytes[2]) };
    }
    const kib = /([\d.]+)\s*KiB\s*\/\s*([\d.]+)\s*KiB/i.exec(text);
    return kib ? { current: Math.round(Number(kib[1]) * 1024), total: Math.round(Number(kib[2]) * 1024) } : undefined;
}

@injectable()
export class BuildServiceImpl implements BuildService {
    protected client: BuildClient | undefined;

    /** Windows rush: PlatformIO's command; its first arguments are in pioArgs (`-m platformio` on Windows). */
    protected get pio(): string { return pioCommand()[0]; }
    protected get pioArgs(): string[] { return pioCommand().slice(1); }
    // OWNSTUDIO_BUILD_PYTHON: a test's stand-in for the flash tool (tools/storyboard-shots' fake-flash), not a second Python.
    protected get python(): string { return process.env.OWNSTUDIO_BUILD_PYTHON || ownstudioPython(); }

    setClient(client: BuildClient | undefined): void { this.client = client; }

    async identity(folder: string): Promise<BuildIdentity> {
        this.validate(folder);
        return setupBuildIdentity(folder);
    }

    async lastBuild(folder: string): Promise<BuildResult | undefined> {
        this.validate(folder);
        const manifestPath = path.join(folder, '.pio', 'ownstudio', 'manifest.json');
        try {
            const manifest = JSON.parse(await fs.promises.readFile(manifestPath, 'utf8')) as BuildManifest;
            const image = path.join(path.dirname(manifestPath), manifest.image);
            if (!fs.existsSync(image)) { return undefined; }
            return { identity: manifest.build, image, manifest: manifestPath, bytes: manifest.bytes, duration_ms: 0 };
        } catch {
            return undefined;
        }
    }

    /**
     * L1 (ADR 0038): PlatformIO keeps a library it already holds, so a copy at another commit than the setup's pin
     * (after a restore, a switch) is dropped first and the build fetches the pin. Never stops a build.
     */
    protected async syncLibraries(folder: string): Promise<void> {
        try {
            const { stdout } = await exec(ownstudioPython(), ['-m', 'ownstudio_lab.libraries', 'sync', folder], { env: { ...process.env, PYTHONUNBUFFERED: '1' } });
            const dropped = (JSON.parse(stdout) as { dropped?: string[] }).dropped ?? [];
            if (dropped.length) {
                this.emit('build', `Libraries at another commit than the setup's pin, fetched again: ${dropped.join(', ')}`);
            }
        } catch (error) {
            console.warn('libraries not synced before the build', error);
        }
    }

    async build(folder: string): Promise<BuildResult> {
        this.validate(folder);
        await this.stopCodeTools();     // one PlatformIO at a time in .pio: the build wins, the index runs again after
        const started = Date.now();
        const identity = await setupBuildIdentity(folder);
        const ownBuild = path.join(folder, '.pio', 'ownstudio');
        await fs.promises.mkdir(ownBuild, { recursive: true });
        const header = path.join(ownBuild, 'build_identity.h');
        await fs.promises.writeFile(header, this.header(identity));
        await fs.promises.writeFile(identityScript(header), IDENTITY_SCRIPT);
        await this.syncLibraries(folder);
        this.emit('build', '> pio run');
        const generated = await this.snapshotGeneratedCoreFiles(folder);
        try {
            await this.run('build', this.pio, [...this.pioArgs, 'run'], folder, { ...this.buildEnv(header), ...shortBuildDir(folder) });
        } catch (error) {
            // #107: a module of PlatformIO's store left half installed fails every build: say so, and offer Repair.
            const damaged = damagedModule((error as { lines?: string[] }).lines ?? []);
            if (damaged) {
                this.damaged = damaged;
                throw new Error(`${DAMAGED_MODULES} (${damaged.module}). Repair moves it aside, and the next build installs it again.`);
            }
            throw error;
        } finally {
            await this.restoreGeneratedCoreFiles(folder, generated);
        }
        const built = await this.findImage(shortBuildDir(folder).PLATFORMIO_BUILD_DIR ?? path.join(folder, '.pio', 'build'));
        const image = path.join(ownBuild, 'firmware.mcuboot.bin');
        await fs.promises.copyFile(built, image);
        const data = await fs.promises.readFile(image);
        const manifest: BuildManifest = {
            image: path.basename(image), sha256: createHash('sha256').update(data).digest('hex'), bytes: data.length,
            build: identity, shield: this.setupBoard(folder), shield_version: 'setup',
        };
        const manifestPath = path.join(ownBuild, 'manifest.json');
        await fs.promises.writeFile(manifestPath, JSON.stringify(manifest, undefined, 2) + '\n');
        const duration = Date.now() - started;
        this.emit('build', ansi.green(`Build ${identity.source_hash} ✓ ${Math.round(duration / 1000)} s`));
        void this.refreshCodeTools(folder).catch(() => undefined);
        return { identity, image, manifest: manifestPath, bytes: data.length, duration_ms: duration };
    }

    protected buildEnv(header: string): Record<string, string> {
        return {
            // F10: the compiler's errors and warnings in colour, although it writes into a pipe.
            PLATFORMIO_BUILD_FLAGS: [process.env.PLATFORMIO_BUILD_FLAGS,
                '-Wl,--undefined=ownstudio_build_identity', '-fdiagnostics-color=always'].filter(Boolean).join(' '),
            // #58: the same script at the same path for every build and for the code index. PlatformIO wipes
            // .pio when its settings change, so nothing here may depend on the build.
            PLATFORMIO_EXTRA_SCRIPTS: [process.env.PLATFORMIO_EXTRA_SCRIPTS, `pre:${identityScript(header)}`].filter(Boolean).join('\n'),
        };
    }

    /** #107: the module the last failed build found damaged, for Repair. */
    protected damaged: DamagedModule | undefined;

    async repairModules(folder: string): Promise<string[]> {
        this.validate(folder);
        const damaged = this.damaged;
        if (!damaged) {
            return [];
        }
        await this.stopCodeTools();     // nothing installs into the store while it is repaired
        const done = await repairModule(damaged);
        this.damaged = undefined;
        for (const line of done) {
            this.emit('build', `Repair: ${line}`);
        }
        return done;
    }

    /**
     * #107: `installing` while PlatformIO installs packages or Zephyr modules into its shared store: a build
     * waits for that to end (a kill then left a module half cloned), then stops the index.
     */
    protected codeTools: {
        folder: string; child: ChildProcess; closed: Promise<void>; installing: boolean; installed: Promise<void>;
    } | undefined;

    async refreshCodeTools(folder: string): Promise<'fresh' | 'started' | 'running'> {
        this.validate(folder);
        await excludeFromTimeline(folder, 'compile_commands.json');
        await writeClangdConfig(folder);
        if (this.codeTools?.folder === folder) {
            return 'running';
        }
        if (!codeToolsStale(folder)) {
            return 'fresh';
        }
        const header = path.join(folder, '.pio', 'ownstudio', 'build_identity.h');
        await fs.promises.mkdir(path.dirname(header), { recursive: true });
        await fs.promises.writeFile(identityScript(header), IDENTITY_SCRIPT);
        if (!fs.existsSync(header)) {
            await fs.promises.writeFile(header, this.header(await setupBuildIdentity(folder)));
        }
        const generated = await this.snapshotGeneratedCoreFiles(folder);
        const started = Date.now();
        this.emit('index', 'Code tools: indexing the build for Ctrl+click, completion and hover (about 2 min, in the background)…');
        // #107: in its own process group, so that stopping it stops what it started (git, cmake) too.
        const child = spawn(this.pio, [...this.pioArgs, 'run', '--target', 'compiledb'], {
            cwd: folder, env: { ...process.env, ...this.buildEnv(header), ...shortBuildDir(folder) }, stdio: ['ignore', 'pipe', 'pipe'], detached: true,
        });
        let closed!: () => void;
        let installed!: () => void;
        const tools = {
            folder, child, closed: new Promise<void>(resolve => { closed = resolve; }),
            installing: false, installed: new Promise<void>(resolve => { installed = resolve; }),
        };
        this.codeTools = tools;
        let tail = '';
        const read = (chunk: Buffer): void => {
            tail += chunk.toString();
            const lines = tail.split(/[\r\n]+/);
            tail = lines.pop() ?? '';
            for (const line of lines.map(l => stripAnsi(l))) {
                if (COMPILING.test(line)) {
                    tools.installing = false;
                    installed();
                } else if (INSTALLING.test(line)) {
                    tools.installing = true;
                }
            }
        };
        child.stdout?.on('data', read);
        child.stderr?.on('data', read);
        child.on('error', () => undefined);
        child.on('close', async code => {
            tools.installing = false;
            installed();
            if (this.codeTools?.child === child) {
                this.codeTools = undefined;
            }
            await this.restoreGeneratedCoreFiles(folder, generated);
            await writeClangdConfig(folder).catch(() => undefined);     // F19: the database is there, diagnostics on
            this.emit('index', code === 0
                ? `Code tools ✓ ${Math.round((Date.now() - started) / 1000)} s: Ctrl+click, completion and hover follow the build.`
                : child.killed ? 'Code tools: indexing stopped for the build; it runs again after it.'
                    : `Code tools: indexing failed (exit code ${code}); Build once, then it runs again.`);
            closed();
        });
        return 'started';
    }

    /** Stops a running index and waits until it has put Core's generated files back. */
    protected async stopCodeTools(): Promise<void> {
        const running = this.codeTools;
        if (!running) {
            return;
        }
        if (running.installing) {
            // #107: a kill now would leave a package or module of PlatformIO's shared store half installed.
            this.emit('build', 'Waiting for PlatformIO to finish installing (the code index started it)…');
            // Windows rush: on a new computer this wait is the install of PlatformIO's tools, about 2 GB and 20 min;
            // a line every minute says it is still going.
            const since = Date.now();
            const tick = setInterval(() => this.emit('build', `Still installing PlatformIO's tools: ${Math.round((Date.now() - since) / 60000)} min so far `
                + '(the first time on a computer takes about 20 min and 2 GB).'), 60000);
            try {
                await Promise.race([running.installed, running.closed]);
            } finally {
                clearInterval(tick);
            }
        }
        try {
            process.kill(-running.child.pid!, 'SIGTERM');       // the index and everything it started
        } catch {
            // already gone
        }
        running.child.kill();       // marks it as stopped for the build (its closing message)
        await running.closed;
    }

    async clean(folder: string): Promise<void> {
        this.validate(folder);
        this.emit('clean', '> pio run --target clean');
        // As a build does: an index still running would write into .pio/ownstudio after it is emptied.
        await this.stopCodeTools();
        const generated = await this.snapshotGeneratedCoreFiles(folder);
        try {
            await this.run('clean', this.pio, [...this.pioArgs, 'run', '--target', 'clean'], folder, shortBuildDir(folder));
        } finally {
            await this.restoreGeneratedCoreFiles(folder, generated);
        }
        await fs.promises.rm(path.join(folder, '.pio', 'ownstudio'), { recursive: true, force: true });
        // #62: clangd reads the header through compile_commands.json: without it main.cpp would be all red until a build.
        const header = path.join(folder, '.pio', 'ownstudio', 'build_identity.h');
        await fs.promises.mkdir(path.dirname(header), { recursive: true });
        await fs.promises.writeFile(header, this.header(await setupBuildIdentity(folder)));
        await fs.promises.writeFile(identityScript(header), IDENTITY_SCRIPT);
        this.emit('clean', 'Clean ✓');
    }

    async upload(folder: string, serial?: string): Promise<BuildResult> {
        this.validate(folder);
        const built = await this.lastBuild(folder);
        if (!built) {
            throw new Error('Build the setup before uploading it.');
        }
        const manifestPath = built.manifest;
        const manifest = JSON.parse(await fs.promises.readFile(manifestPath, 'utf8')) as BuildManifest;
        const image = built.image;
        const started = Date.now();
        const args = ['-m', 'ownstudio_lab.flash', manifestPath];
        if (process.env.OWNSTUDIO_MCUMGR) {
            args.push('--mcumgr', process.env.OWNSTUDIO_MCUMGR);
        }
        if (serial) {
            args.push('--board', serial);
        }
        this.emit('flash', `> ${this.python} -m ownstudio_lab.flash ${manifestPath}${serial ? ` --board ${serial}` : ''}`);
        await this.run('flash', this.python, args, folder, { PYTHONUNBUFFERED: '1' });
        const duration = Date.now() - started;
        this.emit('flash', `Flash ${manifest.build.source_hash} ✓ ${Math.round(duration / 1000)} s`, manifest.bytes, manifest.bytes);
        return {
            identity: manifest.build, image, manifest: manifestPath, bytes: manifest.bytes,
            duration_ms: duration,
        };
    }

    async serialCommand(): Promise<SerialCommand> {
        return { command: this.pio, args: [...this.pioArgs, 'device', 'monitor'] };
    }

    protected validate(folder: string): void {
        if (!path.isAbsolute(folder) || !fs.existsSync(path.join(folder, 'platformio.ini'))
            || !fs.existsSync(path.join(folder, 'ownstudio', 'setup.yaml'))) {
            throw new Error('Open an OwnStudio setup before using the build tools.');
        }
    }

    protected emit(phase: BuildPhase, text: string, current?: number, total?: number): void {
        this.client?.onBuildEvent({ phase, text, current, total });
    }

    protected run(phase: BuildPhase, command: string, args: string[], cwd: string,
        extraEnv: Record<string, string | undefined> = {}): Promise<void> {
        return new Promise((resolve, reject) => {
            // F10: PlatformIO colours its lines ([SUCCESS] green, [FAILED] red) only for a terminal, unless forced.
            const colour = command === this.pio ? { PLATFORMIO_FORCE_ANSI: 'true' } : {};
            const child = spawn(command, args, { cwd, env: { ...process.env, ...colour, ...extraEnv }, stdio: ['ignore', 'pipe', 'pipe'] });
            let tail = '';
            const recent: string[] = [];
            const read = (chunk: Buffer): void => {
                tail += chunk.toString();
                const lines = tail.split(/[\r\n]+/);
                tail = lines.pop() ?? '';
                for (const raw of lines) {
                    const line = onlyColours(raw);
                    if (!line) { continue; }
                    recent.push(stripAnsi(line));
                    recent.splice(0, recent.length - 200);
                    const progress = phase === 'flash' ? byteProgress(stripAnsi(line)) : undefined;
                    const shown = progress ? `Uploading ${progress.current} / ${progress.total} bytes` : line;
                    this.emit(phase, shown, progress?.current, progress?.total);
                }
            };
            child.stdout.on('data', read);
            child.stderr.on('data', read);
            child.on('error', error => reject(new Error(`Cannot start ${command}: ${error.message}`)));
            child.on('close', code => {
                if (tail.trim()) {
                    const line = onlyColours(tail.trim());
                    recent.push(stripAnsi(line));
                    const progress = phase === 'flash' ? byteProgress(stripAnsi(line)) : undefined;
                    const shown = progress ? `Uploading ${progress.current} / ${progress.total} bytes` : line;
                    this.emit(phase, shown, progress?.current, progress?.total);
                }
                // #107: the last lines go with the error, for what a build's failure says
                // Windows rush: the line that says what went wrong ("MCUboot: … over …", a compiler's error), not only
                // "python.exe stopped with exit code 1": it is what the notification shows.
                code === 0 ? resolve() : reject(Object.assign(new Error(failureLine(recent) ?? `${path.basename(command)} stopped with exit code ${code}.`),
                    { lines: recent }));
            });
        });
    }

    protected async findImage(root: string): Promise<string> {
        const found: string[] = [];
        const visit = async (folder: string): Promise<void> => {
            for (const entry of await fs.promises.readdir(folder, { withFileTypes: true }).catch(() => [])) {
                const item = path.join(folder, entry.name);
                if (entry.isDirectory()) { await visit(item); }
                else if (entry.isFile() && /(?:firmware\.mcuboot|zephyr\.signed|firmware)\.bin$/.test(entry.name)) { found.push(item); }
            }
        };
        await visit(root);
        const rank = (file: string): number => file.endsWith('firmware.mcuboot.bin') ? 0 : file.endsWith('zephyr.signed.bin') ? 1 : 2;
        found.sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
        if (!found[0]) {
            throw new Error('PlatformIO finished without producing a firmware image.');
        }
        return found[0];
    }

    protected setupBoard(folder: string): string {
        const text = fs.readFileSync(path.join(folder, 'ownstudio', 'setup.yaml'), 'utf8');
        return /^board:\s*([^\s#]+)/m.exec(text)?.[1] ?? 'unknown';
    }

    protected header(identity: BuildIdentity): string {
        return buildIdentityHeader(identity);
    }

    /**
     * Core's PlatformIO pre-scripts derive these tracked files from app.ini at
     * build time. Put them back only when the result is exactly that mechanical
     * rewrite; an unrelated edit made during the build is never overwritten.
     */
    protected async snapshotGeneratedCoreFiles(folder: string): Promise<Array<{ file: string; before: string }>> {
        const relative = ['zephyr/CMakeLists.txt', 'zephyr/boards/owntech/spin/spin.dts'];
        const found: Array<{ file: string; before: string }> = [];
        for (const name of relative) {
            const file = path.join(folder, name);
            const before = await fs.promises.readFile(file, 'utf8').catch(() => undefined);
            if (before === undefined) { continue; }
            found.push({ file, before });
            // #58: PlatformIO's own version of the last build, with its time, so that it finds nothing to
            // rewrite; a newer CMakeLists.txt makes it configure again and recompile every file.
            const kept = await this.keptCoreFile(folder, name);
            if (kept?.before === before) {
                await fs.promises.writeFile(file, kept.after);
                await fs.promises.utimes(file, kept.mtimeMs / 1000, kept.mtimeMs / 1000);
            }
        }
        return found;
    }

    protected async restoreGeneratedCoreFiles(folder: string, files: Array<{ file: string; before: string }>): Promise<void> {
        for (const { file, before } of files) {
            const after = await fs.promises.readFile(file, 'utf8').catch(() => undefined);
            if (after === undefined || after === before) { continue; }
            const name = path.basename(file);
            const mechanical = name === 'CMakeLists.txt'
                ? this.withVersions(after, before) === before
                : after === before.replace('zephyr,console = &lpuart1;', 'zephyr,console = &cdc_acm_uart0;');
            if (mechanical) {
                const { mtimeMs } = await fs.promises.stat(file);
                const keep = keptCorePath(folder, path.relative(folder, file));
                await fs.promises.mkdir(path.dirname(keep), { recursive: true });
                await fs.promises.writeFile(keep, JSON.stringify({ before, after, mtimeMs }));
                await fs.promises.writeFile(file, before);
            }
        }
    }

    protected async keptCoreFile(folder: string, name: string): Promise<{ before: string; after: string; mtimeMs: number } | undefined> {
        try {
            return JSON.parse(await fs.promises.readFile(keptCorePath(folder, name), 'utf8'));
        } catch {
            return undefined;
        }
    }

    protected withVersions(after: string, before: string): string {
        const line = (text: string, key: string): string | undefined => text.split('\n').find(item => item.trim().startsWith(`set(${key} `));
        let restored = after;
        for (const key of ['BOARD', 'SHIELD']) {
            const old = line(before, key);
            const current = line(restored, key);
            if (old && current) { restored = restored.replace(current, old); }
        }
        return restored;
    }
}

/**
 * The header forced into every compiled file (-include). It carries the identity
 * twice: one weak string the linker keeps in the image (U10), and the macros a
 * firmware reports over ThingSet (BUILD_COMMIT, BUILD_DIRTY, BUILD_SOURCE_HASH,
 * read by the buck example's build_identity.cpp), which the Lab checklist
 * compares with the setup (U11).
 */
export function buildIdentityHeader(identity: BuildIdentity): string {
    const c = (text: string) => JSON.stringify(text);
    const value = JSON.stringify(identity).replaceAll('\\', '\\\\').replaceAll('"', '\\"');
    return `// Generated by OwnStudio. The linker keeps one weak copy in the firmware image.\n` +
        `#pragma once\n` +
        `#define BUILD_COMMIT ${c(identity.commit)}\n#define BUILD_DIRTY ${identity.dirty ? 'true' : 'false'}\n` +
        `#define BUILD_SOURCE_HASH ${c(identity.source_hash)}\n` +
        `#if defined(__GNUC__) && !defined(__ASSEMBLER__)\n#ifdef __cplusplus\nextern \"C\"\n#endif\n` +
        `__attribute__((used, weak, section(\".ownstudio_identity\"))) const char ownstudio_build_identity[] = \"${value}\";\n#endif\n`;
}

const keptCorePath = (folder: string, name: string): string => path.join(folder, '.pio', 'ownstudio', 'core', `${name.replaceAll(/[\\/]/g, '_')}.json`);
const identityScript = (header: string): string => path.join(path.dirname(header), 'build_identity.py');

/**
 * #58: the header goes into the files that carry the identity only (main.cpp, for the copy in the image,
 * and those that use its macros, as the examples' build_identity.cpp does), and those are rebuilt when it
 * changes. Forced into every file it was no dependency of any: a fast build would have kept an old identity.
 */
export const IDENTITY_SCRIPT = `# Written by OwnStudio: gives the firmware its build identity.
import os
Import("env")
header = os.path.join(env.subst("$PROJECT_DIR"), ".pio", "ownstudio", "build_identity.h")
source_dir = os.path.realpath(env.subst("$PROJECT_SRC_DIR"))

def with_identity(env, node):
    path = os.path.realpath(node.srcnode().get_abspath())
    if not path.startswith(source_dir + os.sep) or not path.endswith((".cpp", ".c")):
        return node
    with open(path, encoding="utf-8", errors="replace") as source:
        text = source.read()
    carries = os.path.basename(path) == "main.cpp" or any(
        name in text for name in ("BUILD_SOURCE_HASH", "BUILD_COMMIT", "BUILD_DIRTY"))
    if not carries:
        return node
    built = env.Object(node, CCFLAGS=env["CCFLAGS"] + ["-include", header])
    env.Depends(built, header)
    return built

env.AddBuildMiddleware(with_identity)
`;

/**
 * Windows rush: PlatformIO's build folder for a setup. On Windows a short one outside the setup
 * (%LOCALAPPDATA%\OwnStudio\b\<hash of the setup's path>): CMake's file-API names embed the setup's own path, so
 * <home>\setups\<name>\.pio\build passes Windows' 260-character limit and the build stops ("Couldn't find target
 * config"). Elsewhere nothing: PlatformIO's own .pio/build.
 */
export function shortBuildDir(folder: string, platform: NodeJS.Platform = process.platform,
    env: NodeJS.ProcessEnv = process.env): { PLATFORMIO_BUILD_DIR?: string } {
    if (platform !== 'win32' || env.PLATFORMIO_BUILD_DIR) {
        return {};
    }
    const hash = createHash('sha256').update(path.resolve(folder).toLowerCase()).digest('hex').slice(0, 10);
    return { PLATFORMIO_BUILD_DIR: path.join(env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'OwnStudio', 'b', hash) };
}

/** Windows rush: the most telling line of a failed run: Core's MCUboot size check, else the first compiler error. */
export function failureLine(lines: string[]): string | undefined {
    const mcuboot = [...lines].reverse().find(line => /^MCUboot: .* over /.test(line.trim()));
    if (mcuboot) {
        return mcuboot.trim();
    }
    const error = lines.find(line => /(^|\s)(fatal )?error: /.test(line) && !/^\*\*\*/.test(line.trim()));
    return error?.trim();
}
