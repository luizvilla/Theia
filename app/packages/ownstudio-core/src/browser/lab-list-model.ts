// SPDX-License-Identifier: LGPL-2.1-only
// V10 (Q275): which of the Lab's two lists is selected, Experiment at first. Kept apart from the checklists so the
// canvas, which they read, can follow it (tint and chips) without a cycle.
import { injectable } from '@theia/core/shared/inversify';
import { Emitter } from '@theia/core/lib/common';
import { LabList } from '../common/simulation-checklist.js';

@injectable()
export class LabListModel {
    protected readonly onDidChangeEmitter = new Emitter<void>();
    readonly onDidChange = this.onDidChangeEmitter.event;
    protected list: LabList = 'experiment';

    get selected(): LabList { return this.list; }

    select(list: LabList): void {
        if (list !== this.list) {
            this.list = list;
            this.onDidChangeEmitter.fire();
        }
    }
}
