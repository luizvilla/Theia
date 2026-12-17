// SPDX-License-Identifier: LGPL-2.1-only
// T5 (#35, frame T-6): a CodeLens above each OWN_TIMING("…") line of the setup's code: the section's mean, worst and share of
// the budget in the newest Timing check. A click opens the Timing tab with the section selected (its rows in the Inspector).
import * as monaco from '@theia/monaco-editor-core';
import { inject, injectable } from '@theia/core/shared/inversify';
import { Command, CommandContribution, CommandRegistry, Emitter } from '@theia/core/lib/common';
import { FrontendApplicationContribution } from '@theia/core/lib/browser';
import { WorkspaceService } from '@theia/workspace/lib/browser';
import { timingLenses } from '../common/timing-lens.js';
import { TimingModel } from './timing-model.js';
import { TimingContribution } from './timing-contribution.js';

export const TIMING_SECTION_COMMAND: Command = { id: 'ownstudio.timing.section' };

@injectable()
export class TimingLensContribution implements FrontendApplicationContribution, CommandContribution {
    @inject(TimingModel) protected readonly model: TimingModel;
    @inject(TimingContribution) protected readonly timing: TimingContribution;
    @inject(WorkspaceService) protected readonly workspace: WorkspaceService;

    protected readonly changed = new Emitter<void>();

    registerCommands(registry: CommandRegistry): void {
        registry.registerCommand(TIMING_SECTION_COMMAND, {
            execute: async (section: string) => {
                const widget = await this.timing.open();
                widget.select(section);
            },
        });
    }

    onStart(): void {
        this.model.onDidChange(() => this.changed.fire());
        monaco.languages.registerCodeLensProvider({ scheme: 'file', pattern: '**/*.{c,cc,cpp,h,hpp}' }, {
            onDidChange: listener => this.changed.event(() => listener(undefined as never)),
            provideCodeLenses: async model => {
                const root = (await this.workspace.roots)[0]?.resource.path.fsPath();
                if (!root || !model.uri.fsPath.startsWith(root)) {
                    return { lenses: [], dispose: () => undefined };
                }
                const lenses = timingLenses(model.getValue(), this.model.record, this.model.compared).map(lens => ({
                    range: new monaco.Range(lens.line, 1, lens.line, 1),
                    command: { id: TIMING_SECTION_COMMAND.id, title: lens.title, tooltip: lens.tooltip, arguments: [lens.section] },
                }));
                return { lenses, dispose: () => undefined };
            },
        });
    }
}
