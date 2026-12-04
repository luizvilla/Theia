// SPDX-License-Identifier: LGPL-2.1-only
// V10 (frame 22, Q275): the Simulation checklist, and which of the Lab's two lists is selected. The selected list
// sets the canvas tint and the fidelity chips; clicking a list or running from it selects it; Experiment at first.
import { inject, injectable, postConstruct } from '@theia/core/shared/inversify';
import { Emitter } from '@theia/core/lib/common';
import { FileService } from '@theia/filesystem/lib/browser/file-service';
import { WorkspaceService } from '@theia/workspace/lib/browser/workspace-service';
import { ProcedureInfo } from '../common/procedure-protocol.js';
import { ControlCheck, SetupService } from '../common/setup-protocol.js';
import { FidelityChip, LabList, SimulationCheck, SimulationChecklistInput, fidelityChips, simulationChecklist } from '../common/simulation-checklist.js';
import type { InsideBlockId } from '../common/inside-model.js';
import { CanvasState } from './canvas-state.js';
import { LabListModel } from './lab-list-model.js';

@injectable()
export class SimulationChecklistModel {
    @inject(CanvasState) protected readonly canvas: CanvasState;
    @inject(SetupService) protected readonly setups: SetupService;
    @inject(WorkspaceService) protected readonly workspace: WorkspaceService;
    @inject(FileService) protected readonly files: FileService;
    @inject(LabListModel) protected readonly lists: LabListModel;

    protected readonly onDidChangeEmitter = new Emitter<void>();
    readonly onDidChange = this.onDidChangeEmitter.event;
    protected control: ControlCheck | undefined;
    protected checking = 0;
    protected timer: ReturnType<typeof setTimeout> | undefined;

    @postConstruct()
    protected init(): void {
        this.canvas.onDidChange(() => this.onDidChangeEmitter.fire());
        this.lists.onDidChange(() => this.onDidChangeEmitter.fire());
        // control.cpp and what it includes: checked again a moment after a save, as the simulator would compile them.
        this.files.onDidFilesChange(event => {
            if (event.changes.some(change => /\/src\/[^/]+\.(c|cc|cpp|h|hpp)$/.test(change.resource.path.toString()))) {
                this.recheck();
            }
        });
        void this.workspace.roots.then(() => this.recheck(0));
    }

    /** The selected list: Experiment (the board) or Simulation. */
    get selected(): LabList { return this.lists.selected; }

    select(list: LabList): void {
        this.lists.select(list);
    }

    checks(procedure?: ProcedureInfo): SimulationCheck[] {
        return simulationChecklist(this.input(procedure));
    }

    ready(procedure?: ProcedureInfo): boolean {
        return this.checks(procedure).every(check => check.ok);
    }

    /** The chips of the board's inside view, while the Simulation checklist is selected; none for the Experiment one. */
    chips(): Record<InsideBlockId, FidelityChip> | undefined {
        return this.lists.selected === 'simulation' ? fidelityChips(this.canvas.model, this.canvas.setupReading, this.defaults()) : undefined;
    }

    protected recheck(delay = 600): void {
        clearTimeout(this.timer);
        this.timer = setTimeout(async () => {
            const folder = (await this.workspace.roots)[0]?.resource.path.fsPath();
            if (!folder) {
                return;
            }
            const run = ++this.checking;
            const result = await this.setups.checkControl(folder).catch(error => ({ ok: false, message: String(error?.message ?? error) }));
            if (run === this.checking) {
                this.control = result;
                this.onDidChangeEmitter.fire();
            }
        }, delay);
    }

    protected defaults(): SimulationChecklistInput['defaults'] {
        const board = this.canvas.boardDefinition;
        const dead = board?.legs.find(leg => leg.name === 'LEG1')?.dead_time_ns;
        return board ? { frequencyHz: board.default_frequency_hz, deadTimeNs: [dead?.[0] ?? 100, dead?.[1] ?? dead?.[0] ?? 100] } : undefined;
    }

    protected input(procedure?: ProcedureInfo): SimulationChecklistInput {
        return {
            canvas: this.canvas.model,
            reading: this.canvas.setupReading,
            defaults: this.defaults(),
            control: this.control,
            procedure: procedure ? {
                title: procedure.title,
                valid: !procedure.problem && !!procedure.capture && Array.isArray(procedure.targets) && procedure.targets.includes('simulator'),
            } : undefined,
        };
    }
}
