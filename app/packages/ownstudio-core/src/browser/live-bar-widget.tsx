// SPDX-License-Identifier: LGPL-2.1-only
// Slice 3a, W2 (#88), frames 32-34: the live bar, a strip of live values above the centre.
// It stays while procedures open and close; in the Lab it is open, in Design and Code it shows
// only while a run is on, folded to one line with Stop. Its values are the canvas's Monitor
// probes, so they are saved with the setup and come back after a reload.
import * as React from '@theia/core/shared/react';
import { inject, injectable, postConstruct } from '@theia/core/shared/inversify';
import { MessageLoop } from '@theia/core/shared/@lumino/messaging';
import { Widget } from '@theia/core/shared/@lumino/widgets';
import { ReactWidget } from '@theia/core/lib/browser/widgets/react-widget';
import { ApplicationShell, FrontendApplicationContribution, QuickInputService, QuickPickItem, codicon } from '@theia/core/lib/browser';
import type { OwnStudioApplicationShell } from './ownstudio-shell.js';
import { Disposable, MessageService } from '@theia/core/lib/common';
import { OpenerService, open } from '@theia/core/lib/browser/opener-service';
import URI from '@theia/core/lib/common/uri';
import { MissionService } from './mission-service.js';
import { CommandService } from '@theia/core/lib/common/command';
import { CodeReadingModel } from './code-reading-model.js';
import { RETRIEVE_CAPTURE_COMMAND, SHOW_CAPTURE_COMMAND, SerialCaptureState } from './serial-capture.js';
import { NameState, STATE_SHORT, codeNames, nameState, renameProbes, stateSentence } from '../common/names.js';
import { CanvasState } from './canvas-state.js';
import { LIVE_PERIOD_MS, LiveValues, formatValue } from './live-values.js';
import { BoardModel } from './board-model.js';
import { readFault } from '../common/safety-fault.js';
import { ProcedureModel } from './procedure-model.js';
import { CanvasProbe } from '../common/canvas-model.js';
import { WorkbenchId } from '../common/window-layout.js';
import {
    LIVE_BAR_VISIBLE, PROBE_MIME, addMonitor, monitorProbe, csvColumns, recordFileName, gaugeFraction, levelY, liveBarProbes, liveLabel, liveLimit, liveUnit, missingReason,
    removeMonitor, showOf, sparkline
} from '../common/live-bar.js';

export const LIVE_BAR_WIDGET_ID = 'ownstudio.liveBar';
/** The groups "+" offers values from: what the reading loop reads (W1). */
export const LIVE_GROUPS = ['Measurements', 'Converter'];
const OPEN_HEIGHT = 74;
const FOLDED_HEIGHT = 30;
const FOLDED_KEY = 'ownstudio.liveBar.folded';
const SPARK_W = 76;
const SPARK_H = 18;

@injectable()
export class LiveBarWidget extends ReactWidget {

    @inject(CanvasState) protected readonly canvas: CanvasState;
    @inject(LiveValues) protected readonly live: LiveValues;
    @inject(BoardModel) protected readonly board: BoardModel;
    @inject(ProcedureModel) protected readonly procedures: ProcedureModel;
    @inject(QuickInputService) protected readonly quickInput: QuickInputService;
    @inject(MissionService) protected readonly missions: MissionService;
    @inject(MessageService) protected readonly messages: MessageService;
    @inject(OpenerService) protected readonly opener: OpenerService;
    @inject(CodeReadingModel) protected readonly code: CodeReadingModel;
    @inject(SerialCaptureState) protected readonly captures: SerialCaptureState;
    @inject(CommandService) protected readonly commands: CommandService;

    protected workbench: WorkbenchId | undefined;
    protected folded = localStorage.getItem(FOLDED_KEY) === '1';
    protected watched = '';
    /** A hollow tag is being dragged from the canvas: the bar shows where it goes (frame 33). */
    protected probeDrag = false;
    /** ● (frame 32): the bar's values going to a CSV, written by the bridge; the clock in the status counts it. */
    protected recording: { file: string; shown: string; started: number; timer: ReturnType<typeof setInterval> } | undefined;
    protected recordProblem: string | undefined;
    protected subscription: Disposable | undefined;

    @postConstruct()
    protected init(): void {
        this.id = LIVE_BAR_WIDGET_ID;
        this.addClass('ownstudio-live-bar');
        this.canvas.onDidChange(() => this.follow());
        this.live.onDidChange(() => this.update());
        this.code.onDidChange(() => this.layoutBar());       // W13: the capture tile follows the scope in the code
        this.captures.onDidChange(() => this.update());
        this.board.onDidChange(() => this.update());
        this.procedures.onDidChange(() => { this.layoutBar(); this.follow(); });     // W4: Monitor blocks add values for the run
        this.toDispose.push(Disposable.create(() => this.subscription?.dispose()));
        this.toDispose.push(Disposable.create(() => { if (this.recording) { clearInterval(this.recording.timer); void this.board.stopRecording(); } }));
        const dragging = (on: boolean) => (event: DragEvent) => {
            if (!on || event.dataTransfer?.types.includes(PROBE_MIME)) {
                this.probeDrag = on;
                this.update();
            }
        };
        document.addEventListener('dragstart', dragging(true));
        document.addEventListener('dragend', dragging(false));
        // As the canvas: accepted on dragenter and dragover, and kept from the window's own handlers, which refuse
        // a drag that carries no files (without stopPropagation, Chromium never fires the drop).
        const accept = (event: DragEvent) => {
            if (event.dataTransfer?.types.includes(PROBE_MIME)) {
                event.preventDefault();
                event.stopPropagation();
                event.dataTransfer.dropEffect = 'copy';
            }
        };
        this.node.addEventListener('dragenter', accept);
        this.node.addEventListener('dragover', accept);
        this.node.addEventListener('drop', event => {
            const path = event.dataTransfer?.getData(PROBE_MIME);
            if (path) {
                event.preventDefault();
                event.stopPropagation();
                this.probeDrag = false;
                this.add(path);
            }
        });
        this.follow();
        this.layoutBar();
    }

    /** Called by the workbench switch, as the canvas's tint is. */
    setWorkbench(workbench: WorkbenchId): void {
        if (workbench !== this.workbench) {
            this.workbench = workbench;
            this.layoutBar();
        }
    }

    protected get probes(): CanvasProbe[] {
        const own = liveBarProbes(this.canvas.model);
        // W4 (frame 34): a running sequence's Monitor blocks add their values for the run
        const extra = this.monitored.filter(path => !own.some(p => p.object === path)).map(monitorProbe);
        return [...own, ...extra];
    }

    /** The values a running sequence's Monitor blocks watch: outlined on the bar. */
    protected get monitored(): string[] {
        return this.procedures.liveRun?.monitored ?? [];
    }

    /** A value added for the run only: not on the canvas, so it has no × and goes when the run ends. */
    protected forTheRun(p: CanvasProbe): boolean {
        return !liveBarProbes(this.canvas.model).some(q => q.object === p.object);
    }

    /** In the Lab, open (or folded by the person); elsewhere only during a run, folded, with Stop. */
    protected get mode(): 'hidden' | 'open' | 'folded' {
        if (this.workbench === 'lab') {
            return this.folded ? 'folded' : 'open';
        }
        // W13 (frame 44 A): the capture tile is in every workbench, so a scope in the code shows the bar folded there.
        return this.workbench && (this.procedures.running || this.hasCaptureTile) ? 'folded' : 'hidden';
    }

    protected get hasCaptureTile(): boolean {
        return !!this.code.reading?.scope?.retrieve.length;
    }

    relayout(): void {
        this.layoutBar();
    }

    protected layoutBar(): void {
        const mode = this.mode;
        const height = mode === 'hidden' ? 0 : mode === 'folded' ? FOLDED_HEIGHT : OPEN_HEIGHT;
        this.node.dataset.mode = mode;
        this.setHidden(mode === 'hidden');
        this.node.style.minHeight = this.node.style.maxHeight = `${height}px`;
        if (this.parent) {
            this.parent.setHidden(mode === 'hidden');      // the slot above the centre takes no room either
            MessageLoop.sendMessage(this.parent, Widget.Msg.FitRequest);
        }
        this.update();
    }

    /** The values read are the probes': a probe added or removed changes the reading loop's list. */
    protected follow(): void {
        const paths = this.probes.map(p => p.object);
        const key = paths.join('\n');
        if (key !== this.watched) {
            this.watched = key;
            const previous = this.subscription;
            this.subscription = paths.length ? this.live.subscribe(paths) : undefined;
            previous?.dispose();
        }
        this.update();
    }

    protected fold(folded: boolean): void {
        this.folded = folded;
        localStorage.setItem(FOLDED_KEY, folded ? '1' : '0');
        this.layoutBar();
    }

    protected remove(probe: CanvasProbe): void {
        this.canvas.setProbes(removeMonitor(this.canvas.model, probe.object).probes ?? [], `${probe.label} removed from the live bar`);
    }

    /** "+": any value the firmware publishes in the groups the reading loop reads (frame 33). */
    async pick(): Promise<void> {
        if (!this.board.link) {
            await this.quickInput.showQuickPick([{ label: 'Link a board first: the list is what its firmware publishes.' }],
                { title: 'Add a value to the live bar' });
            return;
        }
        const items: (QuickPickItem & { path: string })[] = [];
        for (const group of LIVE_GROUPS) {
            try {
                const values = await this.board.read(group) as Record<string, unknown>;
                for (const name of Object.keys(values ?? {})) {
                    const path = `${group}/${name}`;
                    const shown = this.probes.some(p => p.object === path);
                    items.push({ path, label: liveLabel(path), description: `${path}${liveUnit(path) ? ` · ${liveUnit(path)}` : ''}`,
                        detail: shown ? 'Already on the live bar' : undefined });
                }
            } catch {
                // a group this firmware does not have: nothing to offer from it
            }
        }
        const chosen = await this.quickInput.showQuickPick(items.filter(i => !i.detail).concat(items.filter(i => i.detail)),
            { title: 'Add a value to the live bar', placeholder: 'A data object the firmware publishes' });
        if (chosen) {
            this.add(chosen.path);
        }
    }

    /** From "+" or a tag dropped from the canvas: a probe on the canvas and a value on the bar at once. */
    protected add(path: string): void {
        if (!this.probes.some(p => p.object === path)) {
            this.canvas.setProbes(addMonitor(this.canvas.model, path).probes ?? [], `${liveLabel(path)} added to the live bar`);
        }
    }

    /** ● starts, ■ stops. The columns are the bar's values when it starts; one row per sample, as read. */
    async toggleRecording(): Promise<void> {
        if (this.recording) {
            const { file, shown, timer } = this.recording;
            clearInterval(timer);
            this.recording = undefined;
            this.update();
            let rows: number | undefined;
            try {
                rows = (await this.board.stopRecording()).rows;
            } catch (error) {
                this.recordProblem = `The recording stopped badly: ${error instanceof Error ? error.message : error}`;
            }
            this.update();
            const choice = await this.messages.info(`Live bar recorded: ${rows ?? 'some'} rows in ${shown}.`, 'Open');
            if (choice === 'Open') {
                await open(this.opener, URI.fromFilePath(file));
            }
            return;
        }
        const probes = this.probes;
        const shown = recordFileName(new Date());
        const uri = this.missions.resolve(shown);
        if (!uri || !probes.length) {
            return;
        }
        const names = csvColumns(probes);
        try {
            const file = uri.path.fsPath();
            await this.board.record(file, probes.map((p, i) => ({ path: p.object, name: names[i] })));
            this.recordProblem = undefined;
            this.recording = { file, shown, started: Date.now(), timer: setInterval(() => this.update(), 1000) };
        } catch (error) {
            this.recordProblem = `Cannot record: ${error instanceof Error ? error.message : error}`;
        }
        this.update();
    }

    protected recordButton(): React.ReactNode {
        const can = !!this.board.link && !!this.probes.length;
        const title = this.recording ? `Stop recording (${this.recording.shown})`
            : this.recordProblem ?? (can ? 'Record every value of the live bar to a CSV in the setup\'s records' : 'Link a board and add a value to record');
        return <button className={'ownstudio-live-button ownstudio-live-record' + (this.recording ? ' ownstudio-live-recording' : '')}
            title={title} data-live-record={this.recording ? 'on' : 'off'} disabled={!this.recording && !can} onClick={() => this.toggleRecording()}>
            <span className={codicon(this.recording ? 'debug-stop' : 'circle-filled')} /></button>;
    }

    protected recordClock(): React.ReactNode {
        if (!this.recording) {
            return undefined;
        }
        const s = Math.floor((Date.now() - this.recording.started) / 1000);
        return <span className='ownstudio-live-rec' data-live-rec title={this.recording.shown}>REC {Math.floor(s / 60)}:{String(s % 60).padStart(2, '0')}</span>;
    }

    protected status(): { live: boolean; text: string; title: string } {
        if (this.procedures.running) {
            // W4: a sequence reads the bar's values through the link it holds; other runs keep the link to themselves
            const at = this.procedures.liveRun?.valuesAt;
            if (at !== undefined && Date.now() - at < 2000) {
                return { live: true, text: 'from the run', title: 'The run holds the board link and reads these values for the bar.' };
            }
            return { live: false, text: 'paused', title: 'The run holds the board link: the values come back when it ends.' };
        }
        if (!this.board.link) {
            return { live: false, text: 'no board', title: 'No board is linked: the live bar reads it once one is.' };
        }
        if (this.board.busy) {
            return { live: false, text: 'paused', title: 'A run or an upload holds the board link: the values come back when it ends.' };
        }
        if (this.live.problem) {
            return { live: false, text: 'stopped', title: this.live.problem };
        }
        return { live: true, text: `${1000 / LIVE_PERIOD_MS} Hz`, title: `Read every ${LIVE_PERIOD_MS} ms over ThingSet; ${this.live.failed} failed reads skipped` };
    }

    protected render(): React.ReactNode {
        const mode = this.mode;
        if (mode === 'hidden') {
            return undefined;
        }
        const status = this.status();
        const probes = this.probes;
        const head = <div className='ownstudio-live-status' title={status.title} data-live={status.live}>
            <span><span className='ownstudio-live-dot' /> <b>live</b></span> <span className='ownstudio-live-rate'>{status.text}</span>{this.recordClock()}</div>;
        const stop = this.procedures.running && <button className='theia-button ownstudio-live-stop' data-live-stop
            onClick={() => this.procedures.stop(this.procedures.liveRun)}><span className={codicon('debug-stop')} /> Stop</button>;
        if (mode === 'folded') {
            return <div className='ownstudio-live-row ownstudio-live-folded'>
                {head}
                <div className='ownstudio-live-inline'>{probes.map(p => <span key={p.object} className='ownstudio-live-pair' data-live-path={p.object}>
                    <span className='ownstudio-live-label'>{p.label}</span> {this.valueText(p)}</span>)}</div>
                {this.captureTile()}
                {stop}
                {this.recording && this.recordButton()}
                {this.workbench === 'lab' && <button className='ownstudio-live-button' title='Open the live bar' data-live-unfold onClick={() => this.fold(false)}>
                    <span className={codicon('chevron-down')} /></button>}
            </div>;
        }
        return <div className='ownstudio-live-row'>
            {head}
            <div className={`ownstudio-live-cells${probes.length ? '' : ' ownstudio-live-none'}`} style={{ ['--ownstudio-live-visible' as string]: LIVE_BAR_VISIBLE }}>
                {probes.map(p => this.cell(p))}
                {this.probeDrag && <div className='ownstudio-live-drop' data-live-drop>drop a blue probe here</div>}
                {!probes.length && !this.probeDrag && <div className='ownstudio-live-empty' data-live-empty>
                    No live values yet: drag a blue tag from the canvas here, or "+" for any value the firmware publishes.</div>}
            </div>
            {this.captureTile()}
            {stop}
            <button className='ownstudio-live-button' title='Add a value to the live bar' data-live-add onClick={() => this.pick()}>
                <span className={codicon('add')} /></button>
            {this.recordButton()}
            <button className='ownstudio-live-button' title='Fold the live bar to one line' data-live-fold onClick={() => this.fold(true)}>
                <span className={codicon('chevron-up')} /></button>
        </div>;
    }

    /** W14 (ADR 0037): no longer in the code; not on the board yet (the board runs older code); not published. */
    protected stateOf(p: CanvasProbe): NameState {
        const firmware = this.board.firmware;
        return nameState(p.object, codeNames(this.code.reading), !this.live.missing.has(p.object), firmware !== 'prebuilt' && firmware !== 'differs' && firmware !== 'timing');
    }

    protected reason(p: CanvasProbe, state: NameState): string {
        return state === 'not-published' ? missingReason(p.object) : stateSentence(state, p.object.split('/').pop() ?? p.object);
    }

    /** W14: a value whose column left the code, moved onto another column the code prints (no other probe on it). */
    protected renameTo(p: CanvasProbe, to: string): void {
        const probes = this.canvas.model.probes ?? [];
        this.canvas.setProbes(renameProbes(probes, [{ from: p.object, to }]), `Live bar: ${p.object} renamed ${to}`);
    }

    protected renameTargets(p: CanvasProbe): string[] {
        if (!p.object.startsWith('Serial/')) {
            return [];
        }
        const used = new Set((this.canvas.model.probes ?? []).map(q => q.object));
        return [...codeNames(this.code.reading).columns].filter(c => !used.has(c));
    }

    protected valueText(p: CanvasProbe): React.ReactNode {
        const state = this.stateOf(p);
        if (state !== 'shown') {
            return <span className='ownstudio-live-missing' data-live-state={state}>{STATE_SHORT[state]}</span>;
        }
        const value = this.live.values.get(p.object);
        return <><span className='ownstudio-live-number'>{formatValue(value)}</span>{value !== undefined && p.unit && <span className='ownstudio-live-unit'> {p.unit}</span>}</>;
    }

    /** One value, drawn as its probe says (frame 33): a number and its last 10 s, a gauge, a state, or a larger plot. */
    protected cell(p: CanvasProbe): React.ReactNode {
        const state = this.stateOf(p);
        const missing = state !== 'shown';
        const show = showOf(p);
        const limit = liveLimit(p.object, this.canvas.model, this.canvas.boardDefinition?.port_ratings);
        const value = this.live.values.get(p.object);
        const outlined = this.monitored.includes(p.object);
        const forRun = this.forTheRun(p);
        // W16 (frame 58 ①): the tile of a measurement Core's latched fault names goes red; nothing else changes
        const tripped = !!readFault(this.board.link?.safety)?.measurements.some(name => name === liveLabel(p.object));
        return <div key={p.object} className={`ownstudio-live-cell ownstudio-live-show-${show}${outlined ? ' ownstudio-live-monitored' : ''}${tripped ? ' ownstudio-live-tripped' : ''}`}
            data-live-path={p.object} data-live-tripped={tripped || undefined} data-live-missing={missing} data-live-outlined={outlined} data-live-for-run={forRun}
            data-live-show={show} data-live-state={state} title={missing ? this.reason(p, state) : `${p.object}: click for its settings in the Inspector`}
            onClick={() => this.canvas.selectProbe(p.object)}>
            <div className='ownstudio-live-label'>{state === 'gone' ? <s>{p.label}</s> : p.label}
                {!forRun && <button className='ownstudio-live-remove' title={`Remove ${p.label} from the live bar and its probe from the canvas`}
                    data-live-remove={p.object} onClick={e => { e.stopPropagation(); this.remove(p); }}><span className={codicon('close')} /></button>}</div>
            {missing
                ? <div className='ownstudio-live-reason'>{this.reason(p, state)}
                    {state === 'gone' && this.renameTargets(p).length > 0 && <select className='ownstudio-live-rename' data-live-rename={p.object} value=''
                        onClick={e => e.stopPropagation()} onChange={e => this.renameTo(p, e.currentTarget.value)}>
                        <option value=''>Rename to…</option>
                        {this.renameTargets(p).map(c => <option key={c} value={c}>{c.split('/').pop()}</option>)}
                    </select>}</div>
                : show === 'state' ? <div className='ownstudio-live-state'>{typeof value === 'number' && Number.isInteger(value) ? String(value) : formatValue(value)}</div>
                : <>
                    <div className='ownstudio-live-value'>{this.valueText(p)}</div>
                    {show === 'gauge' ? this.gauge(value, limit?.value)
                        : show === 'plot' ? this.plot(p, limit?.value)
                        : <svg className='ownstudio-live-spark' width={SPARK_W} height={SPARK_H} aria-hidden='true'>
                            {this.points(p, SPARK_W, SPARK_H) && <polyline points={this.points(p, SPARK_W, SPARK_H)} />}</svg>}
                </>}
        </div>;
    }

    /** W13 (frame 44 A): when the code has a ScopeMimicry scope with a Retrieve case, the last capture as a thumbnail
     *  (click: the capture in the serial tab) and Retrieve, in every workbench. */
    protected captureTile(): React.ReactNode {
        const scope = this.code.reading?.scope;
        const retrieve = scope?.retrieve[0];
        if (!scope || !retrieve) {
            return undefined;
        }
        const last = this.captures.last;
        const receiving = this.captures.receiving;
        const first = last?.waveform.series?.[0]?.values ?? last?.waveform.v ?? [];
        const samples = first.map((v, i) => ({ t: i, v })).filter(s => Number.isFinite(s.v));
        const points = samples.length > 1 ? sparkline(samples, SPARK_W, SPARK_H, samples[samples.length - 1].t - samples[0].t) : '';
        const stale = !!this.code.state.error;
        return <div className='ownstudio-live-capture' data-live-capture={last ? 'shown' : 'none'} data-live-capture-receiving={receiving?.received}>
            <button className='ownstudio-live-capture-thumb' disabled={!last} data-live-capture-show
                title={last ? `The last capture of ${scope.name} (${last.channels.join(', ')}): click to open it` : `No capture of ${scope.name} yet`}
                onClick={() => void this.commands.executeCommand(SHOW_CAPTURE_COMMAND.id)}>
                <span className='ownstudio-live-label'>capture</span>
                {receiving
                    ? <span className='ownstudio-live-capture-progress'>{receiving.received}{receiving.total ? ` / ${receiving.total}` : ''}</span>
                    : <svg className='ownstudio-live-spark' width={SPARK_W} height={SPARK_H} aria-hidden='true'>{points && <polyline points={points} />}</svg>}
            </button>
            <button className='theia-button ownstudio-live-capture-retrieve' data-live-capture-retrieve={retrieve} disabled={stale || !!receiving}
                title={stale ? 'main.cpp does not read: fix it and save first' : `Retrieve the capture (sends '${retrieve}')`}
                onClick={() => void this.commands.executeCommand(RETRIEVE_CAPTURE_COMMAND.id)}>{retrieve}</button>
        </div>;
    }

    protected points(p: CanvasProbe, w: number, h: number, range?: readonly [number, number]): string {
        return sparkline(this.live.history.get(p.object) ?? [], w, h, undefined, range);
    }

    /** From zero to the limit line; red past 90 % of it. Without a known limit, the number alone. */
    protected gauge(value: unknown, limit: number | undefined): React.ReactNode {
        if (limit === undefined || typeof value !== 'number') {
            return <div className='ownstudio-live-gauge-none'>no limit known</div>;
        }
        const f = gaugeFraction(value, limit);
        return <div className='ownstudio-live-gauge' data-gauge-fraction={f.toFixed(3)} data-gauge-near={f > 0.9}>
            <div style={{ width: `${f * 100}%` }} /></div>;
    }

    /** Two cells wide, zero to the limit, the limit line dashed at the top. */
    protected plot(p: CanvasProbe, limit: number | undefined): React.ReactNode {
        const w = SPARK_W * 2 + 6;
        const h = 22;
        const samples = this.live.history.get(p.object) ?? [];
        const top = Math.max(limit ?? 0, ...samples.map(s => s.v));
        const range: [number, number] | undefined = limit !== undefined ? [Math.min(0, ...samples.map(s => s.v)), top] : undefined;
        const points = this.points(p, w, h, range);
        return <svg className='ownstudio-live-plotline' width={w} height={h} aria-hidden='true'>
            {range && limit !== undefined && <line className='ownstudio-live-limit' x1={0} x2={w} y1={levelY(limit, h, range)} y2={levelY(limit, h, range)} />}
            {points && <polyline points={points} />}</svg>;
    }
}

/** Puts the live bar in its place above the centre, once the shell and the canvas exist. */
@injectable()
export class LiveBarContribution implements FrontendApplicationContribution {
    @inject(ApplicationShell) protected readonly shell: ApplicationShell;
    @inject(LiveBarWidget) protected readonly bar: LiveBarWidget;

    onStart(): void {
        (this.shell as OwnStudioApplicationShell).liveBarSlot?.addWidget(this.bar);
        this.bar.relayout();
    }
}
