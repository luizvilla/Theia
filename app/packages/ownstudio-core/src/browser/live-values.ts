// SPDX-License-Identifier: LGPL-2.1-only
import { inject, injectable, postConstruct } from '@theia/core/shared/inversify';
import { Disposable, Emitter } from '@theia/core/lib/common';
import { BoardClientImpl, BoardModel } from './board-model.js';
import { LiveSample } from '../common/board-protocol.js';
import { splitPath } from '../common/panel-format.js';

/** The reading loop's period (W1): 10 Hz, one ThingSet request per group (round 37). */
export const LIVE_PERIOD_MS = 100;
const HISTORY_MS = 60000;

export interface Sample { t: number; v: number; }

/**
 * Live data object values for panels, the data object table and the checklist. Views
 * subscribe to paths; the board bridge's reading loop (W1) reads the groups holding them
 * every 100 ms and sends one sample per tick. A failed read sends nothing for that tick:
 * the value keeps its last reading and `failed` counts it, it is never filled in.
 */
@injectable()
export class LiveValues {

    @inject(BoardModel) protected readonly board: BoardModel;
    @inject(BoardClientImpl) protected readonly client: BoardClientImpl;

    readonly values = new Map<string, unknown>();
    readonly history = new Map<string, Sample[]>();
    /** Watched values the firmware does not publish. */
    readonly missing = new Set<string>();
    /** Reads that failed since the watch began (skipped, never shown). */
    failed = 0;
    problem: string | undefined;

    protected readonly onDidChangeEmitter = new Emitter<void>();
    readonly onDidChange = this.onDidChangeEmitter.event;
    protected subscriptions = new Map<string, number>();
    protected watching = '';
    protected rewatchQueued = false;

    @postConstruct()
    protected init(): void {
        this.client.onValuesEvent(sample => this.receive(sample));
    }

    get live(): boolean {
        return !!this.board.link && !this.board.busy;
    }

    subscribe(paths: string[]): Disposable {
        for (const p of paths) {
            this.subscriptions.set(p, (this.subscriptions.get(p) ?? 0) + 1);
        }
        this.rewatch();
        return Disposable.create(() => {
            for (const p of paths) {
                const n = (this.subscriptions.get(p) ?? 1) - 1;
                n > 0 ? this.subscriptions.set(p, n) : this.subscriptions.delete(p);
            }
            this.rewatch();
        });
    }

    /** W4: the values the views watch, for a sequence run that reads them through its own link. */
    get watched(): string[] {
        return [...this.subscriptions.keys()].sort();
    }

    /** W4: a sample read by a sequence run (frame 34), taken as the reading loop's own. */
    ingest(sample: LiveSample): void {
        this.receive(sample);
    }

    async write(path: string, value: unknown): Promise<void> {
        const [group, name] = splitPath(path);
        await this.board.write(group, { [name]: value });
    }

    /** Views subscribe and unsubscribe in bursts (a re-render): the bridge hears the result once. */
    protected rewatch(): void {
        if (this.rewatchQueued) {
            return;
        }
        this.rewatchQueued = true;
        queueMicrotask(async () => {
            this.rewatchQueued = false;
            const paths = [...this.subscriptions.keys()].sort();
            const key = paths.join('\n');
            if (key === this.watching) {
                return;
            }
            this.watching = key;
            this.failed = 0;
            for (const path of [...this.missing]) {
                if (!this.subscriptions.has(path)) {
                    this.missing.delete(path);
                }
            }
            try {
                await this.board.watch(paths, LIVE_PERIOD_MS / 1000);
                this.problem = undefined;
            } catch (error) {
                this.watching = '';
                this.problem = error instanceof Error ? error.message : String(error);
                this.onDidChangeEmitter.fire();
            }
        });
    }

    protected receive(sample: LiveSample): void {
        const now = sample.t * 1000;
        // Views hear of a sample only when something they show changed: an idle board sends the same values ten times a second.
        let changed = sample.failed !== this.failed || this.problem !== undefined;
        for (const [path, value] of Object.entries(sample.values)) {
            if (!this.subscriptions.has(path)) {
                continue;
            }
            changed ||= this.values.get(path) !== value || this.missing.has(path);
            this.values.set(path, value);
            this.missing.delete(path);
            if (typeof value === 'number') {
                const samples = this.history.get(path) ?? [];
                samples.push({ t: now, v: value });
                while (samples.length && samples[0].t < now - HISTORY_MS) {
                    samples.shift();
                }
                this.history.set(path, samples);
            }
        }
        for (const path of sample.missing ?? []) {
            changed ||= !this.missing.has(path);
            this.missing.add(path);
        }
        this.failed = sample.failed;
        this.problem = undefined;
        if (changed) {
            this.onDidChangeEmitter.fire();
        }
    }
}

/** type: the data object's declared type, when known; whole-number types print without decimals. */
export function formatValue(value: unknown, type?: string): string {
    if (typeof value === 'number' && type && type !== 'float') {
        return String(value);
    }
    if (typeof value === 'number') {
        const abs = Math.abs(value);
        return abs !== 0 && abs < 1 ? value.toFixed(3) : value.toFixed(2);
    }
    if (value === undefined || value === null) {
        return '—';
    }
    return String(value);
}
