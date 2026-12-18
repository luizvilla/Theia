// SPDX-License-Identifier: LGPL-2.1-only
// One owner for the U10 build actions used by the Code toolbar, status bar and
// Board menu. Process output goes to Theia's existing Build output tab.
import { FrontendApplicationContribution } from '@theia/core/lib/browser/frontend-application-contribution';
import { inject, injectable, postConstruct } from '@theia/core/shared/inversify';
import { CommandContribution, CommandRegistry, CommandService, Emitter, MessageService } from '@theia/core/lib/common';
import { codicon, KeybindingContribution, KeybindingRegistry, Widget, WidgetManager } from '@theia/core/lib/browser';
import { TabBarToolbarContribution, TabBarToolbarRegistry } from '@theia/core/lib/browser/shell/tab-bar-toolbar';
import { WorkspaceService } from '@theia/workspace/lib/browser';
import { OutputChannel, OutputChannelManager, OutputChannelSeverity } from '@theia/output/lib/browser/output-channel';
import { TerminalService } from '@theia/terminal/lib/browser/base/terminal-service';
import { BuildClient, BuildEvent, BuildResult, BuildService, DAMAGED_MODULES, stripAnsi } from '../common/build-protocol.js';
import { uploadTarget } from '../common/board-protocol.js';
import { SetupService } from '../common/setup-protocol.js';
import { BOTTOM_SLOTS } from '../common/window-layout.js';
import { CanvasWidget } from './canvas-widget.js';
import { RunGuard } from './run-guard.js';
import { BoardModel } from './board-model.js';
import { SELECT_BOARD_COMMAND } from './board-contribution.js';

export const BUILD_COMMAND = { id: 'ownstudio.setup.build', category: 'OwnStudio', label: 'Build' };
export const UPLOAD_COMMAND = { id: 'ownstudio.setup.upload', category: 'OwnStudio', label: 'Upload' };
export const BUILD_UPLOAD_COMMAND = { id: 'ownstudio.setup.buildUpload', category: 'OwnStudio', label: 'Build and upload' };
export const CLEAN_COMMAND = { id: 'ownstudio.setup.clean', category: 'OwnStudio', label: 'Clean' };
export const SERIAL_COMMAND = { id: 'ownstudio.setup.serial', category: 'OwnStudio', label: 'Serial' };

@injectable()
export class BuildClientImpl implements BuildClient {
    protected readonly eventEmitter = new Emitter<BuildEvent>();
    readonly onEvent = this.eventEmitter.event;
    onBuildEvent(event: BuildEvent): void { this.eventEmitter.fire(event); }
}

@injectable()
export class BuildContribution implements CommandContribution, KeybindingContribution, TabBarToolbarContribution, FrontendApplicationContribution {
    @inject(BuildService) protected readonly builds: BuildService;
    @inject(BuildClientImpl) protected readonly client: BuildClientImpl;
    @inject(SetupService) protected readonly setups: SetupService;
    @inject(WorkspaceService) protected readonly workspace: WorkspaceService;
    @inject(OutputChannelManager) protected readonly outputs: OutputChannelManager;
    @inject(TerminalService) protected readonly terminals: TerminalService;
    @inject(MessageService) protected readonly messages: MessageService;
    @inject(WidgetManager) protected readonly widgets: WidgetManager;
    @inject(BoardModel) protected readonly board: BoardModel;
    @inject(CommandService) protected readonly commands: CommandService;
    @inject(RunGuard) protected readonly guard: RunGuard;

    protected busy = false;
    protected progress: { report(update: { message?: string; work?: { done: number; total: number } }): void; cancel(): void } | undefined;
    protected readonly changed = new Emitter<void>();

    @postConstruct()
    protected init(): void { this.client.onEvent(event => this.receive(event)); }

    /** F5 (Q177): a setup that opens without its compile database gets one, in the background. */
    async onDidInitializeLayout(): Promise<void> {
        const folder = (await this.workspace.roots)[0]?.resource.path.fsPath();
        if (folder && await this.setups.isSetup(folder).catch(() => false)) {
            void this.builds.refreshCodeTools(folder).catch(() => undefined);
        }
    }

    registerCommands(registry: CommandRegistry): void {
        registry.registerCommand(BUILD_COMMAND, {
            execute: () => this.perform('Building the setup', true, async folder => { await this.build(folder); }),
            isEnabled: () => !this.busy,
        });
        registry.registerCommand(UPLOAD_COMMAND, {
            // W8 (Q295): during a board run, asked first: keep running, or stop the run, then upload
            execute: async () => await this.guard.allowUpload('Upload')
                && this.perform('Uploading to the board', true, async folder => { await this.upload(folder); }),
            isEnabled: () => !this.busy,
        });
        registry.registerCommand(BUILD_UPLOAD_COMMAND, {
            execute: async () => await this.guard.allowUpload('Build and upload')
                && this.perform('Building and uploading', true, async folder => { await this.build(folder); await this.upload(folder); }),
            isEnabled: () => !this.busy,
        });
        registry.registerCommand(CLEAN_COMMAND, {
            execute: () => this.perform('Cleaning the build', true, async folder => {
                await this.builds.clean(folder);
                await this.board.refreshIdentity();
                this.messages.info('Build files cleaned.');
            }),
            isEnabled: () => !this.busy,
        });
        registry.registerCommand(SERIAL_COMMAND, {
            execute: () => this.openSerial(), isEnabled: () => !this.busy,
        });
    }

    /** #62 (Q243): PlatformIO's own keys; plain Ctrl+B, U and L are the editor's. */
    registerKeybindings(registry: KeybindingRegistry): void {
        for (const [command, key] of [[BUILD_COMMAND, 'b'], [UPLOAD_COMMAND, 'u'], [CLEAN_COMMAND, 'l']] as const) {
            registry.registerKeybinding({ command: command.id, keybinding: `ctrlcmd+alt+${key}` });
        }
    }

    registerToolbarItems(registry: TabBarToolbarRegistry): void {
        const items = [
            [BUILD_COMMAND, 10],
            [UPLOAD_COMMAND, 11],
            [BUILD_UPLOAD_COMMAND, 12],
            [CLEAN_COMMAND, 13],
            [SERIAL_COMMAND, 14],
        ] as const;
        for (const [command, priority] of items) {
            // Clean and Serial go to the toolbar's "…" menu: with Timing check, six buttons squeezed the file tabs
            const rare = command === CLEAN_COMMAND || command === SERIAL_COMMAND;
            registry.registerItem({
                id: `toolbar.${command.id}`, command: command.id, text: command.label,
                tooltip: command === UPLOAD_COMMAND || command === BUILD_UPLOAD_COMMAND
                    ? `${command.label}: replaces the board's firmware; this cannot be undone, only uploaded again from an older dot` : command.label,
                group: rare ? '1_setup' : 'navigation', priority, onDidChange: this.changed.event,
                isVisible: (widget?: Widget) => !!widget?.id.startsWith('code-editor-opener:'),
            });
        }
    }

    protected get output(): OutputChannel { return this.outputs.getChannel('Build output'); }

    /** K3: the last lines a build printed, for an agent whose build failed. */
    protected recent: string[] = [];

    protected receive(event: BuildEvent): void {
        this.output.appendLine(event.text);
        if (event.phase !== 'index') {
            this.recent.push(stripAnsi(event.text));
            this.recent.splice(0, Math.max(0, this.recent.length - 200));
        }
        if (event.phase === 'index') {
            return;     // F5: the background index writes to Build output, never into another action's progress
        }
        const progress = event.current !== undefined && event.total
            ? `${event.current.toLocaleString()} / ${event.total.toLocaleString()} bytes`
            : stripAnsi(event.text);
        this.progress?.report({ message: progress,
            work: event.current !== undefined && event.total ? { done: event.current, total: event.total } : undefined });
    }

    protected async perform(label: string, clear: boolean, action: (folder: string) => Promise<void>): Promise<void> {
        if (this.busy) { return; }
        const folder = await this.setupFolder();
        if (!folder) { return; }
        this.busy = true;
        this.changed.fire();
        if (clear) { this.output.clear(); }
        this.output.show({ preserveFocus: false });
        this.progress = await this.messages.showProgress({ text: label });
        try {
            await action(folder);
        } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            this.output.appendLine(`Error: ${message}`, OutputChannelSeverity.Error);     // F10: red
            if (message.startsWith(DAMAGED_MODULES)) {
                // #107: PlatformIO's store mended in one click, then the build again
                const repair = 'Repair';
                void this.messages.error(`${label} failed: ${message}`, repair).then(chosen => chosen !== repair ? undefined
                    : this.perform('Repairing PlatformIO\'s modules, then building', false, async again => {
                        if (!(await this.builds.repairModules(again)).length) {
                            throw new Error('Nothing was left to repair: build again.');
                        }
                        await this.build(again);
                    }));
            } else {
                this.messages.error(`${label} failed: ${message}`);
            }
        } finally {
            this.progress?.cancel();
            this.progress = undefined;
            this.busy = false;
            this.changed.fire();
        }
    }

    /** K3 (Q366): an agent's ownstudio-build: the same build as the Build button, in this window, with its answer. */
    async buildForAgent(): Promise<{ ok: boolean; text: string }> {
        if (this.busy) {
            return { ok: false, text: 'A build or an upload is already running in OwnStudio: wait for it, then build again.' };
        }
        let answer = { ok: false, text: 'No setup is open in OwnStudio.' };
        this.recent = [];
        await this.perform('Building the setup for the AI agent', true, async folder => {
            try {
                const result = await this.build(folder);
                answer = { ok: true, text: `Build ${result.identity.source_hash} finished in ${Math.round(result.duration_ms / 1000)} s: one build dot on the timeline.` };
            } catch (error) {
                const message = error instanceof Error ? error.message : String(error);
                answer = { ok: false, text: [`The build failed: ${message}`, '', ...this.recent.slice(-60)].join('\n').trimEnd() };
                throw error;
            }
        });
        return answer;
    }

    /** K5 (Q360): an agent's ownstudio-flash during an AI takeover: the Upload button's upload, with its answer. */
    async flashForAgent(): Promise<{ ok: boolean; text: string }> {
        if (this.busy) {
            return { ok: false, text: 'A build or an upload is already running in OwnStudio: wait for it, then flash again.' };
        }
        let answer = { ok: false, text: 'No setup is open in OwnStudio.' };
        await this.perform('Uploading to the board for the AI agent', false, async folder => {
            try {
                const result = await this.upload(folder);
                answer = { ok: true, text: `Flashed ${result.identity.source_hash} to the board: one flash dot on the timeline.` };
            } catch (error) {
                answer = { ok: false, text: `The flash failed: ${error instanceof Error ? error.message : String(error)}` };
                throw error;
            }
        });
        return answer;
    }

    protected async build(folder: string): Promise<BuildResult> {
        const result = await this.builds.build(folder);
        this.canvas()?.setFirmware(`${result.identity.source_hash} ✓`);
        await this.setups.commitEvent(folder, 'build', `Build ${result.identity.source_hash} ✓`);
        await this.board.refreshIdentity();
        this.messages.info(`Build ${result.identity.source_hash} finished in ${Math.round(result.duration_ms / 1000)} s.`);
        return result;
    }

    protected async upload(folder: string): Promise<BuildResult> {
        let target = uploadTarget(this.board.boards, this.board.chosen);
        if (target.kind === 'choose') {
            await this.commands.executeCommand(SELECT_BOARD_COMMAND.id);
            target = uploadTarget(this.board.boards, this.board.chosen);
        }
        if (target.kind !== 'board') {
            throw new Error(target.kind === 'missing' ? target.message : 'Choose the board to upload to with Board › Select board….');
        }
        const canvas = this.canvas();
        canvas?.setFirmware('flashing…');
        // F18: the board link holds the board's port; with it open, the 1200-baud restart
        // request never reaches the board and the upload waits for a bootloader in vain.
        const resume = await this.board.release('flash');
        try {
            const result = await this.builds.upload(folder, target.serial);
            canvas?.setFirmware(`${result.identity.source_hash} ✓`);
            await this.setups.commitEvent(folder, 'flash', `Flash ${result.identity.source_hash} ✓`);
            this.messages.info(`Uploaded ${result.bytes.toLocaleString()} bytes to the board ${target.serial}.`);
            return result;
        } catch (error) {
            canvas?.setFirmware('upload failed');
            throw error;
        } finally {
            await resume();
        }
    }

    protected async openSerial(): Promise<void> {
        const folder = await this.setupFolder();
        if (!folder) { return; }
        const command = await this.builds.serialCommand();
        const terminal = await this.terminals.newTerminal({
            title: 'Serial monitor', iconClass: codicon('plug'), cwd: folder,
            shellPath: command.command, shellArgs: command.args, destroyTermOnClose: true,
        });
        await terminal.start();
        await this.terminals.open(terminal);
    }

    protected async setupFolder(): Promise<string | undefined> {
        const roots = await this.workspace.roots;
        const folder = roots[0]?.resource.path.fsPath();
        if (!folder || !await this.setups.isSetup(folder).catch(() => false)) {
            this.messages.warn('Open an OwnStudio setup first.');
            return undefined;
        }
        return folder;
    }

    protected canvas(): CanvasWidget | undefined {
        return this.widgets.tryGetWidget<CanvasWidget>(BOTTOM_SLOTS[0].widgetId);
    }
}
