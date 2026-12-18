// SPDX-License-Identifier: LGPL-2.1-only
import { emptyReading, SettingChange, SetupReading, WriteResult } from '../common/setup-reading.js';
import { writeSetting } from './setup-writer.js';
import { readSetup } from './setup-reader.js';
import { readCode } from './code-reader.js';
import { addCommand, removeCommand } from './code-writer.js';
import { renameInSequence } from '../common/names.js';
import type { StubResult } from '../common/setup-protocol.js';
import type { CodeRead } from '../common/code-reading.js';
import type { SetupRequirements } from '../common/requirement-badges.js';
import { execFile, spawn } from 'child_process';
import { createHash } from 'crypto';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { injectable } from '@theia/core/shared/inversify';
import { dump, load } from 'js-yaml';
import {
    BoardDefinition, DotPreview, ExampleLoaded, MoveResult, PlantSync, SetupHead, SetupService, SetupSummary, StartInfo, TimelineStrip, setupSlug,
    ControlCheck, WiringShown, LibraryRow, UpdatesStatus, CoreUpdateResult, SignInCode, SharingStatus, Person, Gallery, GalleryCard, LibraryProposal, GetThemResult,
    FileWatching,
} from '../common/setup-protocol.js';
import { DesignSheets } from '../common/design-sheet.js';
import type { SetupSkill, SkillAdded, SkillsUpdate } from '../common/skills.js';
import { fileURLToPath } from 'node:url';
import { WiringDiagrams } from './wiring.js';
import { ownstudioPython } from './bundled-tools.js';
import { coreSource } from './core-source.js';
import { normaliseCanvas } from '../common/canvas-model.js';
import { FeedbackNote, feedbackFolderName, feedbackMarkdown } from '../common/feedback.js';

// ES module: where this file is (the bundle, for the backend).
const __dirname = path.dirname(fileURLToPath(import.meta.url));

/**
 * Windows rush: OwnTech's examples as OwnStudio reads them (control.cpp per leg, ADR 0018), pinned before the
 * examples that need Core's calibration metadata (sensors_objects.cpp): fetched on the first start of a machine
 * that has none, so a clean install shows them.
 */
const EXAMPLES_UPSTREAM = 'https://github.com/luizvilla/examples.git';
const EXAMPLES_PIN = '1af7955';

/**
 * Runs the Python side of setups. Locations, each overridable by environment:
 * OWNSTUDIO_HOME (setups and caches, default ~/OwnStudio), OWNSTUDIO_BOARDS
 * (board descriptions, default the repository's boards/, from the bundled backend in app/applications/electron/lib/backend), OWNSTUDIO_EXAMPLES
 * (a clone of OwnTech's examples, default <home>/.cache/examples),
 * OWNSTUDIO_CORE_UPSTREAM (what the Core mirror follows; core-source.ts, the trial's pin to timing/t1).
 */
@injectable()
export class SetupServiceImpl implements SetupService {

    protected get python(): string { return ownstudioPython(); }
    protected get home(): string { return process.env.OWNSTUDIO_HOME || path.join(os.homedir(), 'OwnStudio'); }
    protected get boards(): string { return process.env.OWNSTUDIO_BOARDS || path.resolve(__dirname, '../../../../../boards'); }
    protected get examples(): string { return process.env.OWNSTUDIO_EXAMPLES || path.join(this.home, '.cache', 'examples'); }
    protected get mirror(): string { return path.join(this.home, '.cache', 'core.git'); }

    protected run(module: string, args: string[]): Promise<unknown> {
        return new Promise((resolve, reject) => {
            execFile(this.python, ['-m', module, ...args], { maxBuffer: 16 * 1024 * 1024, env: { ...process.env, PYTHONUNBUFFERED: '1' } },
                (error, stdout, stderr) => {
                    let out: unknown;
                    try { out = JSON.parse(stdout); } catch { out = undefined; }
                    const failure = (out as { error?: string } | undefined)?.error;
                    if (error || failure) {
                        reject(new Error(failure || stderr.trim() || String(error)));
                    } else {
                        resolve(out);
                    }
                });
        });
    }

    /** Windows rush: <home>/feedback/<time>/note.md, its screenshot and context.json, written whole. */
    async saveFeedback(note: FeedbackNote): Promise<string> {
        const when = new Date();
        const dir = path.join(this.home, 'feedback', feedbackFolderName(when));
        await fs.promises.mkdir(dir, { recursive: true });
        const png = note.screenshot?.match(/^data:image\/png;base64,(.+)$/)?.[1];
        if (png) {
            await fs.promises.writeFile(path.join(dir, 'screenshot.png'), Buffer.from(png, 'base64'));
        }
        const context = { ...note.context, platform: `${process.platform} ${os.release()}` };
        await fs.promises.writeFile(path.join(dir, 'context.json'), JSON.stringify(context, undefined, 2), 'utf8');
        await fs.promises.writeFile(path.join(dir, 'note.md'), feedbackMarkdown({ ...note, screenshot: png ? note.screenshot : undefined, context }, when), 'utf8');
        return dir;
    }

    async openFeedbackFolder(): Promise<string> {
        const dir = path.join(this.home, 'feedback');
        await fs.promises.mkdir(dir, { recursive: true });
        openWithSystem(dir);
        return dir;
    }

    async openQuestionnaire(): Promise<string | undefined> {
        const here = path.dirname(fileURLToPath(import.meta.url));
        // The bundled backend sits in app/applications/electron/lib/backend; resources/ is two folders up.
        const page = [path.resolve(here, '..', '..', 'resources', 'questionnaire.html'),
            path.resolve(here, '..', '..', '..', '..', 'applications', 'electron', 'resources', 'questionnaire.html')]
            .find(file => fs.existsSync(file));
        if (page) {
            openWithSystem(page);
        }
        return page;
    }

    protected examplesFetch: Promise<void> | undefined;

    /** Windows rush: clones the pinned examples into <home>/.cache/examples when nothing is there; offline, nothing. */
    protected fetchExamples(): Promise<void> {
        if (process.env.OWNSTUDIO_EXAMPLES || fs.existsSync(this.examples)) {
            return Promise.resolve();
        }
        return this.examplesFetch ??= (async () => {
            const part = `${this.examples}.part`;
            const git = (args: string[]) => new Promise<void>((resolve, reject) =>
                execFile('git', args, { timeout: 180000, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } },
                    error => error ? reject(error) : resolve()));
            try {
                await fs.promises.rm(part, { recursive: true, force: true });
                await fs.promises.mkdir(path.dirname(this.examples), { recursive: true });
                await git(['clone', '--quiet', '--no-checkout', '--filter=blob:none', EXAMPLES_UPSTREAM, part]);
                await git(['-C', part, 'checkout', '--quiet', '--detach', EXAMPLES_PIN]);
                await fs.promises.rename(part, this.examples);
            } catch (error) {
                console.error('OwnTech\'s examples could not be fetched', error);
                await fs.promises.rm(part, { recursive: true, force: true }).catch(() => undefined);
            } finally {
                this.examplesFetch = undefined;
            }
        })();
    }

    async startInfo(): Promise<StartInfo> {
        await this.fetchExamples();
        const info = await this.run('ownstudio_lab.start', ['--home', this.home, '--boards', this.boards, '--examples', this.examples]) as StartInfo;
        return { ...info, home: this.home };
    }

    protected coreUpdatedAt = 0;

    async updateCore(): Promise<{ updated: boolean }> {
        // Offline, an existing mirror serves (S4): a failed update is not an error then.
        const core = coreSource();
        // Windows rush: with a pinned branch, a new mirror fetches main and that branch only (setups.py).
        const updated = await this.run('ownstudio_lab.setups', ['mirror', core.upstream, this.mirror, ...(core.ref ? [core.ref] : [])])
            .then(() => true, e => { if (!fs.existsSync(path.join(this.mirror, 'refs'))) { throw e; } return false; });
        this.coreUpdatedAt = Date.now();
        return { updated };
    }

    async createSetup(board: string, name: string): Promise<string> {
        if (Date.now() - this.coreUpdatedAt > 60_000) {     // F13: New setup updates Core as a stage of its own, just before
            await this.updateCore();
        }
        const base = path.join(this.home, 'setups', setupSlug(name));
        let dest = base;
        for (let n = 2; fs.existsSync(dest); n++) {
            dest = `${base}-${n}`;
        }
        // Windows rush, the trial's pin: the new setup checks out coreSource().ref (timing/t1), see core-source.ts
        const core = coreSource();
        const out = await this.run('ownstudio_lab.setups', ['create', this.mirror, dest, board, name, this.boards, core.upstream,
            ...(core.ref ? [core.ref] : [])]) as { setup: string };
        return out.setup;
    }

    async isSetup(folder: string): Promise<boolean> {
        return fs.existsSync(path.join(folder, 'ownstudio', 'setup.yaml'));
    }

    async describeSetup(folder: string): Promise<SetupSummary | undefined> {
        const file = path.join(folder, 'ownstudio', 'setup.yaml');
        if (!fs.existsSync(file)) {
            return undefined;
        }
        const setup = (load(fs.readFileSync(file, 'utf8')) ?? {}) as { name?: string; board?: string };
        const branch = await new Promise<string | null>(resolve =>
            execFile('git', ['-C', folder, 'symbolic-ref', '--quiet', '--short', 'HEAD'], (error, stdout) => resolve(error ? null : stdout.trim())));
        return { name: setup.name ?? path.basename(folder), board: setup.board ?? '', branch };
    }

    protected setupFile(folder: string): string { return path.join(folder, 'ownstudio', 'setup.yaml'); }

    async readCanvas(folder: string): Promise<unknown> {
        const setup = (load(fs.readFileSync(this.setupFile(folder), 'utf8')) ?? {}) as { canvas?: unknown };
        return setup.canvas ?? { nodes: [], wires: [] };
    }

    async writeCanvas(folder: string, canvas: unknown): Promise<void> {
        const file = this.setupFile(folder);
        const setup = (load(fs.readFileSync(file, 'utf8')) ?? {}) as Record<string, unknown>;
        setup.canvas = canvas;
        const text = dump(setup, { sortKeys: false, lineWidth: 120 });
        fs.writeFileSync(file, text);
        this.ownSetupWrite.set(folder, createHash('sha256').update(text).digest('hex'));
        await this.writePlant(folder);
    }

    /** V14: the setup.yaml OwnStudio last wrote, by folder: a file event for it is OwnStudio's own. */
    protected readonly ownSetupWrite = new Map<string, string>();

    async fileWatching(folder?: string): Promise<FileWatching> {
        try {
            return await this.run('ownstudio_lab.file_watching', [folder || this.home]) as FileWatching;
        } catch (error) {
            // The check could not run: that says nothing about the limits, so no warning (the log keeps why).
            console.warn(`OwnStudio: the file-watching check did not run: ${error}`);
            return { ok: true };
        }
    }

    async canvasWrittenElsewhere(folder: string): Promise<unknown | undefined> {
        const own = this.ownSetupWrite.get(folder);
        if (this.syncing.has(folder) || (own !== undefined && own === this.digest(this.setupFile(folder)))) {
            return undefined;
        }
        return this.readCanvas(folder).catch(() => undefined);
    }

    /**
     * F2 (Q172): the canvas is the one home of Vin, Rload, L and C; the plant file follows it on
     * every canvas save. The content written is remembered, so the PulsimGui watcher can tell
     * OwnStudio's own write from a save in PulsimGui. A plant that cannot be written (a setup
     * without one) never stops the canvas from saving.
     */
    protected async writePlant(folder: string): Promise<void> {
        try {
            const result = await this.run('ownstudio_lab.plant_values', ['write', folder]) as { plant: string };
            this.ownPlantWrite.set(folder, { digest: this.digest(path.join(folder, result.plant)), head: await this.headCommit(folder) });
        } catch (error) {
            console.warn(`OwnStudio: the plant of ${folder} does not follow the canvas: ${error instanceof Error ? error.message : error}`);
        }
    }

    /**
     * Where HEAD is and how often it has moved: its commit and the size of its reflog, which grows with every
     * commit and checkout (H0 → a dot → back to H0 is a move). '' when it cannot be read.
     */
    protected headCommit(folder: string): Promise<string> {
        return new Promise(resolve => execFile('git', ['-C', folder, 'rev-parse', 'HEAD', '--git-path', 'logs/HEAD'], (error, out) => {
            const [head, log] = error ? [] : out.trim().split('\n');
            if (!head) {
                return resolve('');
            }
            fs.promises.stat(path.resolve(folder, log)).then(s => resolve(`${head}:${s.size}`), () => resolve(head));
        }));
    }

    /** The plant OwnStudio last wrote, and where HEAD was then (headCommit). */
    protected readonly ownPlantWrite = new Map<string, { digest: string; head: string }>();

    async isOwnPlantWrite(folder: string): Promise<boolean> {
        const plant = this.plantFile(folder);
        const now = this.digest(plant);
        const own = this.ownPlantWrite.get(folder);
        if (own && own.digest === now) {
            return true;
        }
        // HEAD has not moved since OwnStudio's own write (no commit, no checkout): a different file is a
        // PulsimGui save, even one back to what HEAD has (the canvas's dot may still be pending).
        if (own && own.head && own.head === await this.headCommit(folder)) {
            return false;
        }
        // #67: as the current commit has it, the file comes from a checkout (a restore, another branch, an
        // example), not from PulsimGui; the canvas it goes with was read then.
        return new Promise(resolve => {
            execFile('git', ['-C', folder, 'diff', '--quiet', 'HEAD', '--', path.relative(folder, plant)], error => resolve(!error));
        });
    }

    protected boardChoiceFile(folder: string): string {
        return path.join(folder, '.git', 'ownstudio-board');
    }

    async boardDescription(board: string): Promise<{ path: string; text: string } | undefined> {
        if (!/^[a-z0-9_-]+$/.test(board)) {
            return undefined;
        }
        const file = path.join(this.boards, board, 'board.yaml');
        const text = await fs.promises.readFile(file, 'utf8').catch(() => undefined);
        return text === undefined ? undefined : { path: file, text };
    }

    async boardChoice(folder: string): Promise<string | undefined> {
        const text = await fs.promises.readFile(this.boardChoiceFile(folder), 'utf8').catch(() => '');
        return text.trim() || undefined;
    }

    async setBoardChoice(folder: string, serial: string | undefined): Promise<void> {
        if (!fs.existsSync(path.join(folder, '.git'))) {
            throw new Error('This folder is not a setup (it has no history).');
        }
        if (serial) {
            await fs.promises.writeFile(this.boardChoiceFile(folder), serial + '\n');
        } else {
            await fs.promises.rm(this.boardChoiceFile(folder), { force: true });
        }
    }

    protected plantFile(folder: string): string {
        const setup = (load(fs.readFileSync(this.setupFile(folder), 'utf8')) ?? {}) as { plant?: string | { file?: string } };
        const file = typeof setup.plant === 'string' ? setup.plant : setup.plant?.file;
        return path.join(folder, file ?? 'ownstudio/plant/missing.pulsim');
    }

    protected digest(file: string): string {
        return fs.existsSync(file) ? createHash('sha256').update(fs.readFileSync(file)).digest('hex') : '';
    }

    async commitEvent(folder: string, event: string, summary: string, exclude: string[] = []): Promise<void> {
        await this.run('ownstudio_lab.setups', ['event', folder, event, summary, ...exclude]);
    }

    async takeoverMark(folder: string, reason?: string): Promise<void> {
        await this.run('ownstudio_lab.setups', ['takeover', folder, ...(reason ? [reason] : [])]);
    }

    async writeWhole(file: string, text: string): Promise<void> {
        const part = `${file}.${process.pid}.${Date.now()}.part`;
        await fs.promises.mkdir(path.dirname(file), { recursive: true });
        await fs.promises.writeFile(part, text, 'utf8');
        await fs.promises.rename(part, file);
    }

    async readSetup(folder: string): Promise<SetupReading> {
        const main = path.join(folder, 'src', 'main.cpp');
        return fs.existsSync(main) ? readSetup(fs.readFileSync(main, 'utf8')) : emptyReading(false);
    }

    async readCode(folder: string): Promise<CodeRead> {
        const main = path.join(folder, 'src', 'main.cpp');
        const objects = path.join(folder, 'data_objects.yaml');
        return readCode(fs.existsSync(main) ? fs.readFileSync(main, 'utf8') : undefined,
            fs.existsSync(objects) ? fs.readFileSync(objects, 'utf8') : undefined);
    }

    addSerialCommand(text: string, char: string, label: string): Promise<StubResult> {
        return addCommand(text, char, label);
    }

    async renameInSequences(folder: string, paths: { from: string; to: string }[], dryRun = false): Promise<string[]> {
        const dir = path.join(folder, 'ownstudio', 'procedures');
        const changed: string[] = [];
        for (const name of fs.existsSync(dir) ? fs.readdirSync(dir).filter(f => f.endsWith('.blockly')).sort() : []) {
            const file = path.join(dir, name);
            const out = renameInSequence(fs.readFileSync(file, 'utf8'), paths);
            if (out !== undefined) {
                if (!dryRun) {
                    fs.writeFileSync(file, out);
                }
                changed.push(path.relative(folder, file));
            }
        }
        return changed;
    }

    removeSerialCommand(text: string, char: string): Promise<StubResult> {
        return removeCommand(text, char);
    }

    readSetupText(text: string): Promise<SetupReading> {
        return readSetup(text);
    }

    async checkControl(folder: string): Promise<ControlCheck> {
        return await this.run('ownstudio_lab.setup_code', ['--control', folder]) as ControlCheck;
    }

    writeSetting(text: string, change: SettingChange): Promise<WriteResult> {
        return writeSetting(text, change);
    }

    async boardDefinition(folder: string): Promise<BoardDefinition> {
        const setup = (load(fs.readFileSync(this.setupFile(folder), 'utf8')) ?? {}) as { board?: string };
        if (!setup.board) {
            throw new Error('The setup does not name its board.');
        }
        const description = path.join(this.boards, setup.board, 'board.yaml');
        if (!fs.existsSync(description)) {
            throw new Error(`No board description for ${setup.board}.`);
        }
        return await this.run('ownstudio_lab.board_definition', [description, folder]) as BoardDefinition;
    }

    protected readonly wiring = new WiringDiagrams(() => this.boards);

    wiringDiagram(canvas: unknown): Promise<WiringShown> {
        return this.wiring.show(normaliseCanvas(canvas));
    }

    exportWiring(folder: string, canvas: unknown, format: 'svg' | 'pdf' | 'drawio'): Promise<string> {
        return this.wiring.export(folder, normaliseCanvas(canvas), format);
    }

    editWiring(folder: string, canvas: unknown): Promise<string> {
        return this.wiring.edit(folder, normaliseCanvas(canvas));
    }

    async openPulsimGui(folder: string): Promise<void> {
        if (!await this.isSetup(folder)) {
            throw new Error('Open an OwnStudio setup before opening PulsimGui.');
        }
        // Fail in the OwnStudio window, with the Python error, rather than
        // claiming success for a detached process that exits during imports.
        await this.run('ownstudio_lab.gui', ['check', folder]);
        await new Promise<void>((resolve, reject) => {
            const child = spawn(this.python, ['-m', 'ownstudio_lab.gui', 'open', folder], {
                detached: true, stdio: 'ignore', env: { ...process.env, PYTHONUNBUFFERED: '1' },
            });
            child.once('error', reject);
            child.once('spawn', () => {
                child.unref();
                resolve();
            });
        });
    }

    async syncPlantValues(folder: string): Promise<PlantSync> {
        // V14: setup.yaml is the sync's until it ends (Python writes it, then the canvas's writer does): the canvas does
        // not follow it half-way, or a value shown early lets a second PulsimGui save land before this one's plant write.
        this.syncing.add(folder);
        try {
            return await this.syncPlant(folder);
        } finally {
            this.syncing.delete(folder);
        }
    }

    protected readonly syncing = new Set<string>();

    protected async syncPlant(folder: string): Promise<PlantSync> {
        const result = await this.run('ownstudio_lab.gui', ['sync', folder]) as PlantSync;
        const names = Object.keys(result.changed);
        if (names.length) {
            // Python wrote setup.yaml in its own style; one writer's style keeps the dot's diff to the values.
            await this.writeCanvas(folder, result.canvas);
        }
        const dirty = await new Promise<boolean>((resolve, reject) => {
            execFile('git', ['-C', folder, 'status', '--porcelain', '--', result.plant, 'ownstudio/setup.yaml'],
                (error, stdout, stderr) => error ? reject(new Error(stderr.trim() || String(error))) : resolve(!!stdout.trim()));
        });
        // Nothing PulsimGui knows changed, and the file is the canvas's own: it goes with the canvas's dot.
        if (dirty && (names.length || !await this.isOwnPlantWrite(folder))) {
            const summary = names.length
                ? `simulation: PulsimGui changed ${names.join(', ')}`
                : `simulation: PulsimGui saved ${path.basename(result.plant)}`;
            await this.commitEvent(folder, 'simulate', summary);
        }
        return result;
    }

    async timelineStrip(folder: string): Promise<TimelineStrip> {
        return await this.run('ownstudio_lab.setups', ['strip', folder]) as TimelineStrip;
    }

    head(folder: string): Promise<SetupHead> {
        const git = (...args: string[]) => new Promise<string>(resolve =>
            execFile('git', ['-C', folder, ...args], { timeout: 5000 }, (error, stdout) => resolve(error ? '' : stdout.trim())));
        return Promise.all([git('rev-parse', 'HEAD'), git('symbolic-ref', '--quiet', '--short', 'HEAD')])
            .then(([head, branch]) => ({ head, branch: branch || null }));
    }

    async previewDot(folder: string, commit: string): Promise<DotPreview> {
        return await this.run('ownstudio_lab.setups', ['preview', folder, commit]) as DotPreview;
    }

    async restoreDot(folder: string, commit: string, previewOf?: string): Promise<MoveResult> {
        return await this.run('ownstudio_lab.setups', ['restore', folder, commit, ...(previewOf ? [previewOf] : [])]) as MoveResult;
    }

    async backToLatest(folder: string, previewOf?: string): Promise<MoveResult & { branch: string | null }> {
        return await this.run('ownstudio_lab.setups', ['back', folder, ...(previewOf ? [previewOf] : [])]) as MoveResult & { branch: string | null };
    }

    async milestone(folder: string, name: string): Promise<void> {
        await this.run('ownstudio_lab.setups', ['milestone', folder, name]);
    }

    async newBranch(folder: string, name: string): Promise<string> {
        return (await this.run('ownstudio_lab.setups', ['branch', folder, name]) as { branch: string }).branch;
    }

    async renameBranch(folder: string, branch: string, name: string): Promise<string> {
        return (await this.run('ownstudio_lab.setups', ['rename', folder, branch, name]) as { branch: string }).branch;
    }

    async hideLane(folder: string, branch: string, hidden: boolean): Promise<string[]> {
        return (await this.run('ownstudio_lab.setups', ['hide', folder, branch, hidden ? 'hide' : 'show']) as { hidden: string[] }).hidden;
    }

    async switchBranch(folder: string, branch: string): Promise<void> {
        await this.run('ownstudio_lab.setups', ['switch', folder, branch]);
    }

    async requirements(folder: string): Promise<SetupRequirements> {
        return await this.run('ownstudio_lab.requirements', [folder]) as SetupRequirements;
    }

    async designSheets(folder: string): Promise<DesignSheets> {
        return await this.run('ownstudio_lab.setups', ['design', folder, this.boards]) as DesignSheets;
    }

    async skills(folder: string): Promise<SetupSkill[]> {
        return await this.run('ownstudio_lab.skills', ['status', folder, this.boards]) as SetupSkill[];
    }

    async updateSkills(folder: string, names: string[] = []): Promise<SkillsUpdate> {
        return await this.run('ownstudio_lab.skills', ['update', folder, this.boards, ...names]) as SkillsUpdate;
    }

    async addSkill(folder: string, source: string, pick?: string): Promise<SkillAdded> {
        return await this.run('ownstudio_lab.skills', ['add', folder, source, ...(pick ? [pick] : [])]) as SkillAdded;
    }

    async runDesignSheet(folder: string, sheet: string, args: (string | number)[]): Promise<unknown> {
        if (!/^[a-z][a-z0-9_]*$/.test(sheet)) {
            throw new Error(`not a design sheet name: ${sheet}`);
        }
        const setup = (load(fs.readFileSync(this.setupFile(folder), 'utf8')) ?? {}) as { design?: { directory?: string } };
        const script = path.join(folder, setup.design?.directory ?? 'ownstudio/design', `${sheet}.py`);
        if (!fs.existsSync(script)) {
            throw new Error(`This setup has no design sheet ${sheet} (${path.relative(folder, script)}).`);
        }
        return new Promise((resolve, reject) => {
            execFile(this.python, [script, '--json', '--setup', folder, ...args.map(String)],
                { cwd: folder, timeout: 60000, maxBuffer: 16 * 1024 * 1024, env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1' } }, (error, stdout, stderr) => {
                    if (error) {
                        const last = stderr.trim().split('\n').pop() ?? String(error);
                        reject(new Error(`${sheet}.py: ${last.replace(/^error: /, '')}`));
                        return;
                    }
                    try {
                        resolve(JSON.parse(stdout));
                    } catch {
                        reject(new Error(`${sheet}.py did not print JSON`));
                    }
                });
        });
    }

    async libraries(folder: string, fetch = false): Promise<LibraryRow[]> {
        return await this.run('ownstudio_lab.libraries', ['list', folder, ...(fetch ? ['fetch'] : [])]) as LibraryRow[];
    }

    async setLibrary(folder: string, name: string, on: boolean): Promise<{ commit: string }> {
        return await this.run('ownstudio_lab.libraries', ['set', folder, name, on ? 'on' : 'off']) as { commit: string };
    }

    async addLibrary(folder: string, address: string): Promise<{ name: string; commit: string; pin: string; branch: string | null }> {
        return await this.run('ownstudio_lab.libraries', ['add', folder, address]) as { name: string; commit: string; pin: string; branch: string | null };
    }

    protected updates<T>(command: string, folder: string): Promise<T> {
        return this.run('ownstudio_lab.updates', [command, folder]) as Promise<T>;
    }
    updatesStatus(folder: string): Promise<UpdatesStatus> { return this.updates('status', folder); }
    checkUpdates(folder: string): Promise<UpdatesStatus> { return this.updates('check', folder); }
    updatesSeen(folder: string): Promise<UpdatesStatus> { return this.updates('seen', folder); }
    applyCoreUpdate(folder: string): Promise<CoreUpdateResult> { return this.updates('core', folder); }
    updateLibraries(folder: string): Promise<{ commit: string; moved: string[] }> { return this.updates('libraries', folder); }
    resolveCoreUpdate(folder: string): Promise<NonNullable<UpdatesStatus['resolving']>> { return this.updates('resolve', folder); }
    finishCoreUpdate(folder: string): Promise<{ branch: string; commit: string }> { return this.updates('finish', folder); }
    abortCoreUpdate(folder: string): Promise<UpdatesStatus> { return this.updates('abort', folder); }

    githubWhoami(): Promise<{ signed_in: boolean; login: string | null }> { return this.run('ownstudio_lab.github', ['whoami']) as Promise<{ signed_in: boolean; login: string | null }>; }
    githubStartSignIn(): Promise<SignInCode> { return this.run('ownstudio_lab.github', ['start']) as Promise<SignInCode>; }
    githubPollSignIn(deviceCode: string): Promise<{ state: 'pending' | 'slow_down' | 'signed_in'; login?: string }> {
        return this.run('ownstudio_lab.github', ['poll', deviceCode]) as Promise<{ state: 'pending' | 'slow_down' | 'signed_in'; login?: string }>;
    }
    githubSignOut(): Promise<{ signed_in: boolean }> { return this.run('ownstudio_lab.github', ['sign-out']) as Promise<{ signed_in: boolean }>; }
    sharingStatus(folder: string): Promise<SharingStatus> { return this.run('ownstudio_lab.sharing', ['status', folder]) as Promise<SharingStatus>; }
    share(folder: string, visibility: 'public' | 'private', what: string): Promise<NonNullable<SharingStatus['shared']>> {
        return this.run('ownstudio_lab.sharing', ['share', folder, visibility, what]) as Promise<NonNullable<SharingStatus['shared']>>;
    }
    invite(folder: string, names: string[]): Promise<{ invited: { login: string; accepted: boolean }[] }> {
        return this.run('ownstudio_lab.sharing', ['invite', folder, ...names]) as Promise<{ invited: { login: string; accepted: boolean }[] }>;
    }
    invited(folder: string): Promise<{ login: string; accepted: boolean }[]> { return this.run('ownstudio_lab.sharing', ['invited', folder]) as Promise<{ login: string; accepted: boolean }[]>; }
    publishLibrary(folder: string, name: string): Promise<{ name: string; url: string; commit: string }> {
        return this.run('ownstudio_lab.sharing', ['publish-library', folder, name]) as Promise<{ name: string; url: string; commit: string }>;
    }
    editLibrary(folder: string, name: string): Promise<{ path: string; open: string | null }> {
        return this.run('ownstudio_lab.libraries', ['edit', folder, name]) as Promise<{ path: string; open: string | null }>;
    }
    doneEditing(folder: string, name: string, line: string): Promise<{ commit: string }> {
        return this.run('ownstudio_lab.libraries', ['done', folder, name, line]) as Promise<{ commit: string }>;
    }
    async proposalTitle(folder: string, name: string): Promise<string> {
        return (await this.run('ownstudio_lab.libraries', ['title', folder, name]) as { title: string }).title;
    }
    proposeLibrary(folder: string, name: string, title: string): Promise<LibraryProposal> {
        return this.run('ownstudio_lab.sharing', ['propose', folder, name, title]) as Promise<LibraryProposal>;
    }
    proposals(folder: string): Promise<Record<string, LibraryProposal>> {
        return this.run('ownstudio_lab.sharing', ['proposals', folder]) as Promise<Record<string, LibraryProposal>>;
    }
    getThem(folder: string): Promise<GetThemResult> { return this.run('ownstudio_lab.colleagues', ['get', folder]) as Promise<GetThemResult>; }
    async people(): Promise<Person[]> { return (await this.run('ownstudio_lab.gallery', ['people']) as { people: Person[] }).people; }
    async follow(login: string): Promise<Person[]> { return (await this.run('ownstudio_lab.gallery', ['follow', login]) as { people: Person[] }).people; }
    async unfollow(login: string): Promise<Person[]> { return (await this.run('ownstudio_lab.gallery', ['unfollow', login]) as { people: Person[] }).people; }
    gallery(): Promise<Gallery> { return this.run('ownstudio_lab.gallery', ['gallery']) as Promise<Gallery>; }
    async openCard(card: GalleryCard): Promise<{ setup: string; branch: string; remote: string }> {
        if (Date.now() - this.coreUpdatedAt > 60_000) {     // the copy starts from the Core mirror, as New setup does
            await this.updateCore();
        }
        return await this.run('ownstudio_lab.gallery', ['open', card.owner, card.repo, card.branch, this.mirror,
            coreSource().upstream, card.invitation ?? '']) as { setup: string; branch: string; remote: string };
    }

    async loadExample(folder: string, example: string): Promise<ExampleLoaded> {
        return await this.run('ownstudio_lab.setups', ['example', folder, this.examples, example]) as ExampleLoaded;
    }
}

/** Windows rush: a file or folder in the system's own program (Explorer, the browser). */
function openWithSystem(target: string): void {
    const opener = process.platform === 'win32' ? 'explorer.exe' : process.platform === 'darwin' ? 'open' : 'xdg-open';
    spawn(opener, [target], { detached: true, stdio: 'ignore' }).on('error', () => undefined).unref();
}
