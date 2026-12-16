// SPDX-License-Identifier: LGPL-2.1-only
// Joins the setup canvas, USB/firmware state and live ThingSet measurements
// into SPEC §9's continuously evaluated Lab checklist.
import { inject, injectable, postConstruct } from '@theia/core/shared/inversify';
import { Emitter } from '@theia/core/lib/common';
import { ProcedureInfo } from '../common/procedure-protocol.js';
import { LabCheck, LabChecklistInput, firstFailed, labChecklist, readingsLine } from '../common/lab-checklist.js';
import { CanvasState } from './canvas-state.js';
import { BoardModel } from './board-model.js';
import { LiveValues } from './live-values.js';

const PATHS = [
    'Measurements/rVHigh_V', 'Measurements/rV1Low_V', 'Measurements/rV2Low_V',
    'Measurements/rI1Low_A', 'Measurements/rI2Low_A',
];

const LIVE_FOLLOW_MS = 250;

const liveNumber = (values: Map<string, unknown>, path: string): number | undefined => {
    const value = values.get(path);
    return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
};

@injectable()
export class LabChecklistModel {
    @inject(CanvasState) protected readonly canvas: CanvasState;
    @inject(BoardModel) protected readonly board: BoardModel;
    @inject(LiveValues) protected readonly live: LiveValues;

    protected readonly onDidChangeEmitter = new Emitter<void>();
    readonly onDidChange = this.onDidChangeEmitter.event;

    @postConstruct()
    protected init(): void {
        this.live.subscribe(PATHS);
        // Live values change ten times a second; the checklist and the views that show it follow four times a second.
        let queued: ReturnType<typeof setTimeout> | undefined;
        this.live.onDidChange(() => queued ??= setTimeout(() => { queued = undefined; this.onDidChangeEmitter.fire(); }, LIVE_FOLLOW_MS));
        this.board.onDidChange(() => this.onDidChangeEmitter.fire());
        this.canvas.onDidChange(() => this.onDidChangeEmitter.fire());
    }

    checks(procedure?: ProcedureInfo): LabCheck[] {
        return labChecklist(this.input(procedure));
    }

    ready(procedure?: ProcedureInfo): boolean {
        return this.checks(procedure).every(check => check.ok);
    }

    blocker(procedure?: ProcedureInfo): LabCheck | undefined {
        return firstFailed(this.checks(procedure));
    }

    /** Conditions repeated by the confirmation dialog, so it names this exact bench. */
    confirmationSummary(procedure?: ProcedureInfo): string {
        const checks = this.checks(procedure);
        return checks.filter(check => ['sources', 'safety', 'loads'].includes(check.id) && check.items.length).map(check => check.sentence).join(' ');
    }

    /** W15 (frame 36): the power dialog's short line of live readings, "HIGH 29.9 V, LOW1 −0.4 V". */
    readings(procedure?: ProcedureInfo): string {
        return readingsLine(this.checks(procedure));
    }

    protected input(procedure?: ProcedureInfo): LabChecklistInput {
        const definition = this.canvas.boardDefinition;
        const port = (name: 'LOW1' | 'LOW2') => {
            const rating = definition?.port_ratings[name];
            return {
                voltage: liveNumber(this.live.values, `Measurements/rV${name === 'LOW1' ? '1' : '2'}Low_V`),
                current: liveNumber(this.live.values, `Measurements/rI${name === 'LOW1' ? '1' : '2'}Low_A`),
                voltageMax: rating?.voltage?.high,
                currentMax: rating?.current?.high,
            };
        };
        return {
            canvas: this.canvas.model,
            boardProduct: this.board.link?.product,
            boardsToChoose: this.board.needsChoice ? this.board.boards.length : undefined,
            firmware: this.board.firmware,
            firmwareHash: this.board.link?.build?.rSourceHash,
            latestBuildHash: this.board.identity?.prebuilt?.build.source_hash,
            sourcesHash: this.board.identity?.sources?.source_hash,
            highVoltage: liveNumber(this.live.values, 'Measurements/rVHigh_V'),
            outputs: { LOW1: port('LOW1'), LOW2: port('LOW2') },
            procedure: procedure ? {
                title: procedure.title,
                valid: !procedure.problem && Array.isArray(procedure.targets) && procedure.targets.includes('board') && !!procedure.path,
                needs: procedure.needs,
            } : undefined,
            boardBusy: this.board.busy ? this.board.busyFor : undefined,
            safety: this.board.link?.safety,
        };
    }
}
