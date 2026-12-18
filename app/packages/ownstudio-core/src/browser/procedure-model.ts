// SPDX-License-Identifier: LGPL-2.1-only
import { TimelineModel } from './timeline-model.js';
import { inject, injectable, postConstruct } from '@theia/core/shared/inversify';
import { Emitter } from '@theia/core/lib/common';
import { PreferenceService } from '@theia/core/lib/common/preferences';
import { ConfirmDialog } from '@theia/core/lib/browser';
import { BoardService } from '../common/board-protocol.js';
import { ProcedureClient, ProcedureEvent, ProcedureInfo, ProcedureProgress, ProcedureService } from '../common/procedure-protocol.js';
import type { CalibrationEvent } from '../common/calibration.js';
import { MissionService } from './mission-service.js';
import { BoardModel } from './board-model.js';
import { LabChecklistModel } from './lab-checklist-model.js';
import { LiveValues } from './live-values.js';

export const RUN_PROCEDURE_COMMAND = { id: 'ownstudio.procedure.run', category: 'OwnStudio', label: 'Run a Procedure…' };
export const RUN_SIMULATOR_COMMAND = { id: 'ownstudio.procedure.runSimulator', category: 'OwnStudio', label: 'Run on the Simulator…' };
export const SHOW_RECORD_COMMAND = { id: 'ownstudio.record.show', category: 'OwnStudio', label: 'Show a Test Record' };

@injectable()
export class ProcedureClientImpl implements ProcedureClient {
    protected readonly emitter = new Emitter<{ runId: number; event: ProcedureEvent }>();
    readonly onEvent = this.emitter.event;
    onProcedureEvent(runId: number, event: ProcedureEvent): void {
        this.emitter.fire({ runId, event });
    }
}

export interface ProcedureRun {
    runId: number;
    info: ProcedureInfo;
    target: 'simulator' | 'board';
    started: Date;
    log: string[];
    ask?: { id: number; kind: 'number' | 'confirm'; question: string };
    records: { path: string; verdict: string }[];
    /** #64: the user cancelled this simulation: what it says then is not an error. */
    cancelled?: boolean;
    done?: { status: number; error?: string };
    /** F4: the latest progress of a simulator run. */
    progress?: ProcedureProgress;
    /** A record filed earlier, shown again (from the control center): no process runs. */
    past?: boolean;
    /** Board record being replayed on the simulator after its result-level action. */
    simulationOf?: string;
    /** W4: the sequence file this run was generated from, the line of its procedure that runs, */
    sequence?: string;
    line?: number;
    /** the values its Monitor blocks watch, and when the run last sent the live bar's values (ms). */
    monitored?: string[];
    valuesAt?: number;
    /** W8: what changed in the setup during the run (canvas, code, timeline), as sent to its record. */
    notes?: string[];
    /** W16 (frame 60): the fault Core latched during the run, in its words: the run's result is that trip. */
    fault?: string;
    /** W6: the calibration's events, in order (calibration.py). */
    calibration?: CalibrationEvent[];
}

/** W6: what a run needs beyond its procedure: options for ctx.options, its own power dialog, the values it outlines. */
export interface RunExtras {
    options?: Record<string, string | number>;
    /** checklist: the bench in sentences; readings: its live readings in one short line (W15, frame 36). */
    dialog?: (checklist: string, board: string, readings: string) => { title: string; msg: string; ok: string };
    monitored?: string[];
    /** K5 (Q366): a run of the AI takeover: the person's Start in the takeover dialog stands for the power dialog. */
    takeover?: boolean;
}

/**
 * The mission's procedures and the run in progress. A run on the board that
 * switches the converter on asks the user each time (ADR 0010), and the board
 * link is handed over to the procedure's own process while it runs.
 */
@injectable()
export class ProcedureModel {
    @inject(TimelineModel) protected readonly timeline: TimelineModel;
    @inject(ProcedureService) protected readonly service: ProcedureService;
    @inject(ProcedureClientImpl) protected readonly client: ProcedureClientImpl;
    @inject(BoardService) protected readonly boards: BoardService;
    @inject(BoardModel) protected readonly board: BoardModel;
    @inject(MissionService) protected readonly missions: MissionService;
    @inject(PreferenceService) protected readonly preferences: PreferenceService;
    @inject(LabChecklistModel) protected readonly checklist: LabChecklistModel;
    @inject(LiveValues) protected readonly live: LiveValues;

    procedures: ProcedureInfo[] = [];
    problem: string | undefined;
    /** The run shown (the procedure view, the result): the latest started, or one that asks. */
    current: ProcedureRun | undefined;
    /**
     * W8 (Q295): the runs in progress, at most one per target: a board run and a simulation may run
     * together ("Build and Simulate allowed" during a board run), never two on the board.
     */
    protected active: ProcedureRun[] = [];
    protected restoreBoard: (() => Promise<void>) | undefined;

    protected readonly onDidChangeEmitter = new Emitter<void>();
    readonly onDidChange = this.onDidChangeEmitter.event;

    @postConstruct()
    protected init(): void {
        this.client.onEvent(({ runId, event }) => this.receive(runId, event));
        this.missions.onDidChange(() => this.refresh());
        this.missions.onDidChangeFiles(uris => uris.some(u => /\/(tests|ownstudio)\/procedures\//.test(u.path.toString())) && this.refresh());
        this.timeline.onDidMove(() => void this.refresh());     // F17: a restore rarely changes the procedures: not on the move's path
        this.refresh();
    }

    /**
     * W15 (ADR 0039): a procedure a tab works on (the calibration of one sensor), whose needs the Lab's experiment
     * checklist shows while that tab is shown; undefined: the board's first procedure (the capture).
     */
    protected focusedOn: { info: ProcedureInfo; run: () => void } | undefined;

    get focused(): ProcedureInfo | undefined {
        return this.focusedOn?.info;
    }

    /** A tab shown: its procedure, and what the Lab's "Run on the board" does for it (the calibration runs its own steps). */
    focus(info: ProcedureInfo | undefined, run?: () => void): void {
        const changed = info?.path !== this.focusedOn?.info.path || info?.title !== this.focusedOn?.info.title
            || JSON.stringify(info?.needs) !== JSON.stringify(this.focusedOn?.info.needs);
        this.focusedOn = info && run ? { info, run } : undefined;
        if (changed) {
            this.onDidChangeEmitter.fire();
        }
    }

    /** The Lab's Run on the board for a focused procedure: true when the focus took it. */
    runFocused(): boolean {
        this.focusedOn?.run();
        return !!this.focusedOn;
    }

    /** The procedure the experiment checklist checks: the run on the board, else the focused one, else the first for the board. */
    get experimentProcedure(): ProcedureInfo | undefined {
        return this.boardRun?.info ?? this.focusedOn?.info ?? this.procedures.find(p => p.targets?.includes('board'));
    }

    /** A run is on, on either target. */
    get running(): boolean {
        return this.active.length > 0;
    }

    runningOn(target: 'simulator' | 'board'): ProcedureRun | undefined {
        return this.active.find(run => run.target === target);
    }

    /** W8: the run on the board, which the run guard protects. */
    get boardRun(): ProcedureRun | undefined {
        return this.runningOn('board');
    }

    /** The run the live bar follows and stops: the board's (it reads through the board's link), else the one shown. */
    get liveRun(): ProcedureRun | undefined {
        return this.boardRun ?? this.active.find(run => run === this.current) ?? this.active[0];
    }

    /** The run of a sequence file, in progress or the last one shown. */
    runOf(sequence: string): ProcedureRun | undefined {
        return this.active.find(run => run.sequence === sequence) ?? (this.current?.sequence === sequence ? this.current : undefined);
    }

    /** W8: why a run on this target cannot start now (one run at a time per target), or undefined. */
    busySentence(target: 'simulator' | 'board'): string | undefined {
        const busy = this.runningOn(target);
        return !busy ? undefined : target === 'board'
            ? `"${busy.info.title}" is running on the board: one run at a time on the board. Stop it first, or wait for its end.`
            : `"${busy.info.title}" is running on the simulator: one simulation at a time. Stop it first, or wait for its end.`;
    }

    async refresh(): Promise<void> {
        const root = this.missions.root;
        if (!root) {
            this.procedures = [];
        } else {
            try {
                this.procedures = await this.boards.procedures(root.path.fsPath());
                this.problem = undefined;
            } catch (error) {
                this.procedures = [];
                this.problem = error instanceof Error ? error.message : String(error);
            }
        }
        this.onDidChangeEmitter.fire();
    }

    /** Show a record filed earlier, with its waveform and, for a board record, its simulation. */
    showRecord(path: string, target: 'simulator' | 'board', title = 'Test record'): void {
        if (this.current && !this.current.done) {
            return;
        }
        const info: ProcedureInfo = { path: '', title, targets: [target], tests: [], level: '', power_on: false, doc: '' };
        this.current = { runId: -2, info, target, started: new Date(), log: [], records: [{ path, verdict: '' }],
            done: { status: 0 }, past: true };
        this.onDidChangeEmitter.fire();
    }

    /** Returns false if the user declined or nothing could start. */
    async run(info: ProcedureInfo, target: 'simulator' | 'board', sequence?: string, extras: RunExtras = {}): Promise<boolean> {
        const root = this.missions.root;
        if (!root) {
            return false;
        }
        const busy = this.busySentence(target);
        if (busy) {
            this.problem = busy;
            this.onDidChangeEmitter.fire();
            return false;
        }
        let board: string | undefined;
        let powerToken: string | undefined;
        if (target === 'board') {
            const blocker = this.checklist.blocker(info);
            if (blocker) {
                this.problem = blocker.sentence;
                this.onDidChangeEmitter.fire();
                return false;
            }
            board = this.board.link?.serial_number ?? this.board.target;
            if (!board) {
                this.problem = this.board.needsChoice
                    ? 'Several boards are connected: choose one with Board › Select board….'
                    : 'Connect a board to run a procedure on it.';
                this.onDidChangeEmitter.fire();
                return false;
            }
            if (info.power_on && extras.takeover) {
                powerToken = await this.service.issuePowerToken();
            } else if (info.power_on) {
                const own = extras.dialog?.(this.checklist.confirmationSummary(info), board, this.checklist.readings(info));
                const ok = await new ConfirmDialog(own ? { ...own, cancel: 'Cancel' } : {
                    title: 'Switch the converter on?',
                    msg: `${this.checklist.confirmationSummary(info)} "${info.title}" switches the converter of board ${board} on. `
                        + 'Stay at the bench. The procedure switches '
                        + 'it off at the end or on any error. Your confirmation makes a power token, good for this run only. A power run cannot be undone.',
                    ok: 'Switch on and run',
                    cancel: 'Cancel',
                }).open();
                if (!ok) {
                    return false;
                }
                powerToken = await this.service.issuePowerToken();
            }
            this.restoreBoard = await this.board.release();
        }
        const run: ProcedureRun = { runId: -1, info, target, started: new Date(), log: [], records: [], ...(sequence ? { sequence } : {}),
            ...(extras.monitored ? { monitored: extras.monitored } : {}) };
        this.current = run;
        this.active.push(run);
        this.problem = undefined;
        this.onDidChangeEmitter.fire();
        try {
            run.runId = await this.service.start({
                python: this.preferences.get<string>('ownstudio.python', ''),
                mission: root.path.fsPath(), procedure: info.path, target, board,
                powerToken,
                // W4: a sequence reads the live bar's values through the link it holds
                ...(sequence || extras.monitored ? { watch: this.live.watched } : {}),
                ...(extras.options ? { options: extras.options } : {}),
            });
        } catch (error) {
            this.finish(run, { status: 2, error: error instanceof Error ? error.message : String(error) });
            return false;
        }
        return true;
    }

    /** Rerun the current board record on the simulator, at its filed conditions. */
    async simulateRecord(path: string): Promise<boolean> {
        const root = this.missions.root;
        const previous = this.current;
        const ownsBoardRecord = previous?.target === 'board' || previous?.simulationOf === path;
        if (!root || this.runningOn('simulator') || !previous?.done || !ownsBoardRecord
            || !previous.records.some(record => record.path === path)) {
            return false;
        }
        if (!previous.info.path || !previous.info.targets.includes('simulator')) {
            this.problem = 'This result does not name a procedure that can run on the simulator.';
            this.onDidChangeEmitter.fire();
            return false;
        }
        const run: ProcedureRun = {
            runId: -1, info: previous.info, target: 'simulator', started: new Date(), log: [],
            records: [{ path, verdict: previous.records.find(record => record.path === path)?.verdict ?? '' }],
            simulationOf: path,
        };
        this.current = run;
        this.active.push(run);
        this.onDidChangeEmitter.fire();
        try {
            run.runId = await this.service.start({
                python: this.preferences.get<string>('ownstudio.python', ''),
                mission: root.path.fsPath(), procedure: previous.info.path, target: 'simulator', fromRecord: path,
            });
        } catch (error) {
            this.finish(run, { status: 2, error: error instanceof Error ? error.message : String(error) });
            return false;
        }
        return true;
    }

    /** Run a procedure on the simulator and wait for it (the agent's tool). Never the board. */
    async runOnSimulator(path: string): Promise<ProcedureRun> {
        await this.refresh();
        const info = this.procedures.find(p => p.path === path || p.path.endsWith(`/${path}`));
        if (!info) {
            throw new Error(`no procedure ${path}; the mission has ${this.procedures.map(p => p.path).join(', ') || 'none'}`);
        }
        if (!info.targets.includes('simulator')) {
            throw new Error(`${info.path} does not run on the simulator`);
        }
        if (this.runningOn('simulator')) {
            throw new Error('another procedure is running on the simulator');
        }
        if (!await this.run(info, 'simulator')) {
            throw new Error(this.problem ?? 'the procedure did not start');
        }
        const run = this.current!;
        await new Promise<void>(resolve => {
            if (run.done) {
                resolve();
                return;
            }
            const listener = this.onDidChange(() => {
                if (run.done) {
                    listener.dispose();
                    resolve();
                }
            });
        });
        return run;
    }

    async answer(value: number | boolean | null, asking?: ProcedureRun): Promise<void> {
        const run = asking ?? this.current;
        if (run?.ask) {
            const id = run.ask.id;
            run.ask = undefined;
            this.onDidChangeEmitter.fire();
            await this.service.answer(run.runId, id, value);
        }
    }

    /** Stops a run: the one given, else the one shown if it runs, else the one in progress. */
    async stop(which?: ProcedureRun): Promise<void> {
        const run = which ?? (this.current && !this.current.done ? this.current : this.active[0]);
        if (run && !run.done) {
            run.cancelled = run.target === 'simulator';
            await this.service.stop(run.runId);
        }
    }

    /** W8 (Q295): a change made in the setup during a run, for its record. */
    async note(run: ProcedureRun, text: string): Promise<void> {
        if (!run.done && run.runId >= 0) {
            (run.notes ??= []).push(text);
            await this.service.note(run.runId, text);
            this.onDidChangeEmitter.fire();
        }
    }

    /** W8: stops the board's run and waits until it has ended (its process gone, the board link back). */
    async stopBoardRun(): Promise<void> {
        const run = this.boardRun;
        if (!run) {
            return;
        }
        const ended = new Promise<void>(resolve => {
            const listener = this.onDidChange(() => {
                if (!this.active.includes(run) && !this.restoring) {
                    listener.dispose();
                    resolve();
                }
            });
        });
        await this.stop(run);
        await ended;
    }
    protected restoring = false;
    /** True from a board run's end until the board link is back: who acts on that end waits for it (the overnight W6 run). */
    get boardLinkReturning(): boolean {
        return this.restoring;
    }

    protected receive(runId: number, event: ProcedureEvent): void {
        // A very short procedure may emit before start()'s RPC response carries
        // its id back: its first event owns the pending (-1) run; later events still
        // require the exact id. Runs start one at a time, so one run at most is pending.
        const run = this.active.find(r => r.runId === runId) ?? this.active.find(r => r.runId === -1);
        if (!run) {
            return;
        }
        run.runId = runId;
        switch (event.event) {
            case 'log': run.log.push(event.text); break;
            case 'ask':
                run.ask = { id: event.id, kind: event.kind, question: event.question };
                this.current = run;     // W8: a run that asks is the one shown, whichever started last
                break;
            case 'record': run.records.push({ path: event.path, verdict: event.verdict }); break;
            case 'progress': { const { event: _kind, ...progress } = event; run.progress = progress; break; }
            case 'step': run.line = event.line; break;
            case 'fault': run.fault = event.text; break;
            case 'monitor': run.monitored = [...new Set([...(run.monitored ?? []), ...event.objects])]; break;
            case 'calibration': { const { event: _kind, ...step } = event; (run.calibration ??= []).push(step as CalibrationEvent); break; }
            case 'values': {
                run.valuesAt = Date.now();
                this.live.ingest({ t: event.t, values: event.values, failed: event.failed, missing: event.missing });
                return;     // the live bar hears it from LiveValues
            }
            case 'done': this.finish(run, event); return;
        }
        this.onDidChangeEmitter.fire();
    }

    protected async finish(run: ProcedureRun, done: { status: number; error?: string }): Promise<void> {
        run.done = done;
        run.ask = undefined;
        this.active = this.active.filter(r => r !== run);
        if (!this.current || this.current.done) {
            this.current = run;     // W8: the last run to end is shown, unless another still runs there
        }
        const restore = run.target === 'board' ? this.restoreBoard : undefined;
        if (run.target === 'board') {
            this.restoreBoard = undefined;
            this.restoring = true;
        }
        this.onDidChangeEmitter.fire();
        try {
            await restore?.();
        } finally {
            if (run.target === 'board') {
                this.restoring = false;
                this.onDidChangeEmitter.fire();
            }
        }
        await this.missions.refreshTests();
    }
}
