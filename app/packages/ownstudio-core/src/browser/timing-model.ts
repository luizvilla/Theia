// SPDX-License-Identifier: LGPL-2.1-only
import { inject, injectable, postConstruct } from '@theia/core/shared/inversify';
import { Emitter } from '@theia/core/lib/common';
import { PreferenceService } from '@theia/core/lib/common/preferences';
import { WorkspaceService } from '@theia/workspace/lib/browser';
import { TIMING_STEPS, TimingClient, TimingEvent, TimingRecord, TimingService, TimingStep } from '../common/timing-protocol.js';
import { timingRefusal } from '../common/timing-view.js';
import { BoardModel } from './board-model.js';
import { TimelineModel } from './timeline-model.js';

@injectable()
export class TimingClientImpl implements TimingClient {
    protected readonly emitter = new Emitter<TimingEvent>();
    readonly onEvent = this.emitter.event;
    onTimingEvent(event: TimingEvent): void { this.emitter.fire(event); }
}

export type StepState = 'waiting' | 'running' | 'done' | 'failed';

/** The Timing check as the window sees it (T2's events), and the newest record with the one before it (T4, T6). */
@injectable()
export class TimingModel {
    @inject(TimingService) protected readonly service: TimingService;
    @inject(TimingClientImpl) protected readonly client: TimingClientImpl;
    @inject(BoardModel) protected readonly board: BoardModel;
    @inject(WorkspaceService) protected readonly workspace: WorkspaceService;
    @inject(PreferenceService) protected readonly preferences: PreferenceService;
    @inject(TimelineModel) protected readonly timeline: TimelineModel;

    running = false;
    /** T7: the run is only "Put my firmware back". */
    restoring = false;
    steps: Record<TimingStep, { state: StepState; text: string }> = this.freshSteps();
    walking: { state: string; index: number; count: number } | undefined;
    error: string | undefined;
    started = 0;
    /** The newest record, and the one it is compared with (the previous run, or one chosen with "Compare with…"). */
    record: TimingRecord | undefined;
    compared: TimingRecord | undefined;

    protected readonly changed = new Emitter<void>();
    readonly onDidChange = this.changed.event;
    protected readonly finished = new Emitter<{ status: number; record?: string; error?: string }>();
    readonly onDidFinish = this.finished.event;
    protected resume: (() => Promise<void>) | undefined;
    protected filed: string | undefined;

    @postConstruct()
    protected init(): void {
        this.client.onEvent(event => void this.receive(event));
        // T6: restoring a dot (or leaving it) brings back the records the setup had there: the newest is shown.
        let head: string | undefined;
        this.timeline.onDidChange(() => {
            const now = this.timeline.strip?.head;
            if (now && now !== head) {
                const first = head === undefined;
                head = now;
                if (!first && !this.running) {
                    void this.refresh();
                }
            }
        });
        void this.refresh();
    }

    protected freshSteps(): Record<TimingStep, { state: StepState; text: string }> {
        return Object.fromEntries(TIMING_STEPS.map(s => [s, { state: 'waiting', text: '' }])) as Record<TimingStep, { state: StepState; text: string }>;
    }

    protected get python(): string { return this.preferences.get<string>('ownstudio.python', ''); }

    async folder(): Promise<string | undefined> {
        return (await this.workspace.roots)[0]?.resource.path.fsPath();
    }

    /** Runs a check of the open setup: the board's link is given up from the flash to the user's firmware back. */
    async run(): Promise<void> {
        const folder = await this.folder();
        if (!folder || this.running) {
            return;
        }
        const refusal = timingRefusal(this.board.firmware, !!this.board.link);
        if (refusal) {
            this.steps = this.freshSteps();
            this.error = refusal;
            this.changed.fire();
            this.finished.fire({ status: 2, error: refusal });
            return;
        }
        this.running = true;
        this.restoring = false;
        this.steps = this.freshSteps();
        this.walking = undefined;
        this.error = undefined;
        this.filed = undefined;
        this.started = Date.now();
        this.changed.fire();
        const serial = this.board.target ?? this.board.link?.serial_number;
        this.resume = await this.board.release('flash');
        try {
            await this.service.run(folder, this.python, serial);
        } catch (error) {
            await this.receive({ event: 'done', status: 2, error: error instanceof Error ? error.message : String(error) });
        }
    }

    /** A new dialog starts from five waiting steps, unless a check is running. */
    prepare(): void {
        if (!this.running) {
            this.steps = this.freshSteps();
            this.walking = undefined;
            this.error = undefined;
        }
    }

    /** T7: the board still holds the TIMING image: flash the user's firmware back (the restore step only). */
    async restoreFirmware(): Promise<void> {
        const folder = await this.folder();
        if (!folder || this.running) {
            return;
        }
        this.running = true;
        this.restoring = true;
        this.steps = this.freshSteps();
        this.error = undefined;
        this.filed = undefined;
        this.changed.fire();
        const serial = this.board.target ?? this.board.link?.serial_number;
        this.resume = await this.board.release('flash');
        try {
            await this.service.restore(folder, this.python, serial);
        } catch (error) {
            await this.receive({ event: 'done', status: 2, error: error instanceof Error ? error.message : String(error) });
        }
    }

    async stop(): Promise<void> {
        await this.service.stop();
    }

    protected async receive(event: TimingEvent): Promise<void> {
        if (event.event === 'step') {
            this.steps[event.step] = { state: event.state, text: event.text };
        } else if (event.event === 'walk') {
            this.walking = { state: event.state, index: event.index, count: event.count };
        } else if (event.event === 'record') {
            this.filed = event.path;
        } else if (event.event === 'done') {
            this.running = false;
            this.restoring = false;
            this.error = event.error;
            const resume = this.resume;
            this.resume = undefined;
            await resume?.();
            await this.refresh();
            this.changed.fire();
            this.finished.fire({ status: event.status, record: this.filed, error: event.error });
            return;
        }
        this.changed.fire();
    }

    /** The newest record and the one before it. */
    async refresh(): Promise<void> {
        const folder = await this.folder();
        if (!folder) {
            return;
        }
        try {
            this.record = await this.service.latest(folder, this.python) ?? undefined;
            this.compared = this.record?.previous ? await this.service.load(this.record.previous).catch(() => undefined) : undefined;
        } catch {
            this.record = undefined;
            this.compared = undefined;
        }
        this.changed.fire();
    }

    /** T6: "Compare with…" an earlier run, or a restored dot's record. */
    async show(recordPath: string, comparedPath?: string | null): Promise<void> {
        this.record = await this.service.load(recordPath);
        const other = comparedPath === undefined ? this.record.previous : comparedPath;
        this.compared = other ? await this.service.load(other).catch(() => undefined) : undefined;
        this.changed.fire();
    }

    async compareWith(recordPath: string): Promise<void> {
        this.compared = await this.service.load(recordPath);
        this.changed.fire();
    }

    list(): Promise<Array<Pick<TimingRecord, 'path' | 'verdict' | 'headline' | 'date' | 'identity'>>> {
        return this.folder().then(f => f ? this.service.list(f, this.python) : []);
    }
}
