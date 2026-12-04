// SPDX-License-Identifier: LGPL-2.1-only
import { inject, injectable } from '@theia/core/shared/inversify';
import { FrontendApplicationContribution, StatusBar, StatusBarAlignment } from '@theia/core/lib/browser';
import { LabChecklistModel } from './lab-checklist-model.js';
import { ProcedureModel } from './procedure-model.js';
import { SimulationChecklistModel } from './simulation-checklist-model.js';

/** Keeps the status bar's "experiment n/6 · simulation n/5" entry in step with the Lab's two lists (V10, frame 22). */
@injectable()
export class LabChecklistContribution implements FrontendApplicationContribution {
    @inject(LabChecklistModel) protected readonly checklist: LabChecklistModel;
    @inject(ProcedureModel) protected readonly procedures: ProcedureModel;
    @inject(SimulationChecklistModel) protected readonly simulation: SimulationChecklistModel;
    @inject(StatusBar) protected readonly statusBar: StatusBar;

    onStart(): void {
        this.checklist.onDidChange(() => this.render());
        this.simulation.onDidChange(() => this.render());
        this.procedures.onDidChange(() => this.render());
        this.render();
    }

    onStop(): void {
        this.statusBar.removeElement('ownstudio.lab-checklist');
    }

    protected render(): void {
        const procedure = this.procedures.procedures.find(p => p.targets?.includes('board'));
        const simulated = this.procedures.procedures.find(p => p.capture && p.targets?.includes('simulator'));
        const lists = [['experiment', this.checklist.checks(procedure)], ['simulation', this.simulation.checks(simulated)]] as const;
        const failed = lists.flatMap(([name, checks]) => checks.filter(check => !check.ok).map(check => `${name}: ${check.label}: ${check.sentence}`));
        const selected = lists.find(([name]) => name === this.simulation.selected)![1];
        this.statusBar.setElement('ownstudio.lab-checklist', {
            text: `${selected.every(check => check.ok) ? '$(check)' : '$(error)'} ${lists.map(([name, checks]) =>
                `${name} ${checks.filter(check => check.ok).length}/${checks.length}`).join(' · ')}`,
            tooltip: failed.length ? failed.join('\n') : 'Every check of both lists holds.',
            className: selected.some(check => !check.ok) ? 'ownstudio-board-warning' : undefined,
            alignment: StatusBarAlignment.RIGHT,
            priority: 998,
        });
    }
}
