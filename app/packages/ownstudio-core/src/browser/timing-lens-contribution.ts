// SPDX-License-Identifier: LGPL-2.1-only
// T5 (#35, frame T-6): a CodeLens above each OWN_TIMING("…") line of the setup's code: the section's mean, worst and share of
// the budget in the newest Timing check. A click opens the Timing tab with the section selected (its rows in the Inspector).
import * as monaco from '@theia/monaco-editor-core';
import { inject, injectable } from '@theia/core/shared/inversify';
import { Command, CommandContribution, CommandRegistry, Emitter } from '@theia/core/lib/common';
import { ApplicationShell, FrontendApplicationContribution, WidgetManager } from '@theia/core/lib/browser';
import { WorkspaceService } from '@theia/workspace/lib/browser';
import { timingLenses } from '../common/timing-lens.js';
import { readCriticalTask } from '../common/critical-blocks.js';
import { TimingModel } from './timing-model.js';
import { TimingContribution } from './timing-contribution.js';
import { BLOCKS_OPEN_COMMAND, BLOCKS_WIDGET_ID, BlocksWidget } from './blocks-widget.js';

export const TIMING_SECTION_COMMAND: Command = { id: 'ownstudio.timing.section' };

@injectable()
export class TimingLensContribution implements FrontendApplicationContribution, CommandContribution {
    @inject(TimingModel) protected readonly model: TimingModel;
    @inject(TimingContribution) protected readonly timing: TimingContribution;
    @inject(WorkspaceService) protected readonly workspace: WorkspaceService;
    @inject(WidgetManager) protected readonly widgets: WidgetManager;
    @inject(ApplicationShell) protected readonly shell: ApplicationShell;

    protected readonly changed = new Emitter<void>();

    registerCommands(registry: CommandRegistry): void {
        registry.registerCommand(TIMING_SECTION_COMMAND, {
            execute: async (section: string) => {
                const widget = await this.timing.open();
                widget.select(section);
            },
        });
        // T9 (ADR 0036): the Blocks view, beside the code.
        registry.registerCommand(BLOCKS_OPEN_COMMAND, {
            execute: async () => {
                const widget = await this.widgets.getOrCreateWidget<BlocksWidget>(BLOCKS_WIDGET_ID);
                if (!widget.isAttached) {
                    const editor = this.shell.currentWidget?.id.startsWith('code-editor-opener:') ? this.shell.currentWidget : undefined;
                    await this.shell.addWidget(widget, { area: 'main', ...(editor ? { mode: 'split-right', ref: editor } : {}) });
                }
                await widget.refresh();
                await this.shell.activateWidget(widget.id);
            },
        });
    }

    onStart(): void {
        this.model.onDidChange(() => this.changed.fire());
        monaco.languages.registerCodeLensProvider({ scheme: 'file', pattern: '**/*.{c,cc,cpp,h,hpp}' }, {
            onDidChange: listener => this.changed.event(() => listener(undefined as never)),
            provideCodeLenses: async model => {
                const root = (await this.workspace.roots)[0]?.resource.path.fsPath();
                // Windows rush: C:\ and c:\ are the same folder (Monaco and Theia spell the drive differently)
                const fold = (p: string) => /^[a-zA-Z]:/.test(p) ? p.toLowerCase() : p;
                if (!root || !fold(model.uri.fsPath).startsWith(fold(root))) {
                    return { lenses: [], dispose: () => undefined };
                }
                const text = model.getValue();
                const lenses = timingLenses(text, this.model.record, this.model.compared).map(lens => ({
                    range: new monaco.Range(lens.line, 1, lens.line, 1),
                    command: { id: TIMING_SECTION_COMMAND.id, title: lens.title, tooltip: lens.tooltip, arguments: [lens.section] },
                }));
                // T9: "View as blocks" above the critical task's definition.
                const task = readCriticalTask(text);
                if (task) {
                    lenses.unshift({ range: new monaco.Range(task.from, 1, task.from, 1),
                        command: { id: BLOCKS_OPEN_COMMAND.id, title: '$(extensions) View as blocks', tooltip: 'The critical task as blocks, beside the code, with each block\'s measured time (read-only)', arguments: [] } });
                }
                return { lenses, dispose: () => undefined };
            },
        });
    }
}
