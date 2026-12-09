// SPDX-License-Identifier: LGPL-2.1-only
import * as React from '@theia/core/shared/react';
import uPlot from 'uplot';
import 'uplot/dist/uPlot.min.css';
import { inject, injectable, postConstruct } from '@theia/core/shared/inversify';
import { Message } from '@theia/core/shared/@lumino/messaging';
import { ReactWidget } from '@theia/core/lib/browser/widgets/react-widget';
import { OpenerService, codicon, open } from '@theia/core/lib/browser';
import URI from '@theia/core/lib/common/uri';
import { FileService } from '@theia/filesystem/lib/browser/file-service';
import { CommandService } from '@theia/core/lib/common';
import { ProcedureModel } from './procedure-model.js';
import { MissionService } from './mission-service.js';
import { ProcedureProgress, statusText } from '../common/procedure-protocol.js';
import { eventWindow, Waveform, parseWaveform } from '../common/waveform.js';
import { Band, TestRecord, bands, clip, compareCases, formatConditions, twinPath, whatIfNotice } from '../common/overlay.js';
import { OPEN_PULSIMGUI_COMMAND } from './pulsimgui-contribution.js';
import { SetupService } from '../common/setup-protocol.js';
import { ControlLoopSheet, PredictedStep, predictedAt, predictionArgs } from '../common/design-sheet.js';
import { Column, RippleCase, StepCurve, cellText, stepTable } from '../common/step-table.js';

export const PROCEDURE_WIDGET_ID = 'ownstudio.procedure';
// Theia's esbuild pipeline selects uPlot's ESM entry even for this CommonJS
// TypeScript output, so the constructor is its default export at runtime.
const UPlot = ((uPlot as unknown as { default?: typeof uPlot }).default ?? uPlot) as typeof uPlot;

interface PlotProps { waveform: Waveform; predicted?: PredictedStep; simulated?: Waveform; }

const PREDICTED = { name: 'Predicted V_LOW1_V', stroke: '#b49cf0' };
const PLOT_COLOURS = ['#d99128', '#2c8dbf', '#2f9e60', '#9b6dcc'];

/** uPlot owns its canvas: React only gives it a mount and the accessible controls around it. */
class InteractiveCapturePlot extends React.Component<PlotProps> {
    protected readonly mount = React.createRef<HTMLDivElement>();
    protected plot: uPlot | undefined;
    protected visible: boolean[] = [];
    protected resize: ResizeObserver | undefined;

    componentDidMount(): void {
        this.build();
        // #83: the plot follows its column's width (the table wraps below it when the view is narrow).
        if (this.mount.current && typeof ResizeObserver !== 'undefined') {
            this.resize = new ResizeObserver(() => {
                const width = this.width();
                if (this.plot && Math.abs(this.plot.width - width) > 2) {
                    this.plot.setSize({ width, height: 300 });
                }
            });
            this.resize.observe(this.mount.current);
        }
    }
    componentDidUpdate(previous: PlotProps): void {
        if (previous.waveform !== this.props.waveform || previous.predicted !== this.props.predicted || previous.simulated !== this.props.simulated) {
            this.plot?.destroy();
            this.build();
        }
    }
    componentWillUnmount(): void { this.resize?.disconnect(); this.plot?.destroy(); }

    protected width(): number { return Math.max(520, Math.min(920, this.mount.current?.clientWidth || 760)); }

    /**
     * The filed channels; (#83) the simulation at the same conditions, each of its channels read at the same times and
     * dashed in its measured channel's colour; then (V1) the predicted step, dashed violet.
     */
    protected channels(): { name: string; values: (number | null)[]; stroke?: string; dash?: number[] }[] {
        const t = this.props.waveform.t;
        const filed = this.props.waveform.series?.filter(channel => channel.values.length === t.length) ?? [];
        // uPlot's gaps are null: a NaN would spoil the whole voltage scale, and every voltage curve with it.
        const gaps = (values: number[]) => values.map(v => Number.isFinite(v) ? v : null);
        const sim = this.props.simulated;
        const simulated = sim ? (sim.series ?? []).filter(c => c.values.length === sim.t.length && filed.some(f => f.name === c.name)).map(c => ({
            name: `Simulated ${c.name}`, values: gaps(predictedAt({ t_s: sim.t, v_out_V: c.values }, t)),
            stroke: PLOT_COLOURS[filed.findIndex(f => f.name === c.name) % PLOT_COLOURS.length], dash: [4, 4] })) : [];
        const predicted = this.props.predicted;
        return [...filed, ...simulated, ...(predicted ? [{ ...PREDICTED, values: gaps(predictedAt(predicted, t)), dash: [6, 3] }] : [])];
    }

    protected build(): void {
        const mount = this.mount.current;
        const series = this.channels();
        if (!mount || !series.length) {
            return;
        }
        this.visible = series.map(() => true);
        const initial = eventWindow(this.props.waveform.t);
        const colours = PLOT_COLOURS;
        const scaleOf = (name: string) => name.endsWith('_A') ? 'current' : 'voltage';
        const options: uPlot.Options = {
            width: this.width(), height: 300,
            scales: { x: { time: false }, voltage: { auto: true }, current: { auto: true } },
            axes: [
                { values: (_u, ticks) => ticks.map(value => `${(value * 1e3).toFixed(1)} ms`) },
                { scale: 'voltage', label: 'V' },
                { scale: 'current', side: 1, label: 'A', grid: { show: false } },
            ],
            cursor: { drag: { x: true, y: false, setScale: true } },
            legend: { show: true },
            series: [{ label: 'Time' }, ...series.map((channel, index) => ({
                label: channel.name, scale: scaleOf(channel.name), stroke: channel.stroke ?? colours[index % colours.length], width: 2,
                ...(channel.dash ? { dash: channel.dash } : {}),
            }))],
            hooks: {
                ready: [plot => {
                    this.addWheelNavigation(plot);
                    plot.setScale('x', { min: initial[0], max: initial[1] });
                }],
                setScale: [(plot, key) => { if (key === 'x') { this.markScale(plot); } }],
            },
        };
        this.plot = new UPlot(options, [this.props.waveform.t, ...series.map(channel => channel.values)] as uPlot.AlignedData, mount);
    }

    /** Wheel zooms around the cursor; Shift+wheel pans. Drag selects a zoom window. */
    protected addWheelNavigation(plot: uPlot): void {
        plot.over.addEventListener('wheel', event => {
            event.preventDefault();
            const scale = plot.scales.x;
            if (scale.min === undefined || scale.max === undefined) {
                return;
            }
            const span = scale.max - scale.min;
            if (event.shiftKey) {
                const shift = span * Math.sign(event.deltaY) * 0.12;
                plot.setScale('x', { min: scale.min + shift, max: scale.max + shift });
            } else {
                const rect = plot.over.getBoundingClientRect();
                const fraction = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width));
                const centre = scale.min + span * fraction;
                const factor = event.deltaY > 0 ? 1.2 : 0.8;
                plot.setScale('x', { min: centre - span * factor * fraction, max: centre + span * factor * (1 - fraction) });
            }
        }, { passive: false });
    }

    protected markScale(plot: uPlot): void {
        const holder = this.mount.current?.parentElement;
        const scale = plot.scales.x;
        if (holder && scale.min !== undefined && scale.max !== undefined) {
            holder.dataset.currentStart = String(scale.min);
            holder.dataset.currentEnd = String(scale.max);
        }
    }

    protected wholeRun(): void {
        const t = this.props.waveform.t;
        this.plot?.setScale('x', { min: t[0], max: t[t.length - 1] });
    }

    protected toggle(index: number): void {
        this.visible[index] = !this.visible[index];
        this.plot?.setSeries(index + 1, { show: this.visible[index] });
        this.forceUpdate();
    }

    render(): React.ReactNode {
        const series = this.channels();
        const initial = eventWindow(this.props.waveform.t);
        return <div className='ownstudio-capture-result' data-view-start={initial[0]} data-view-end={initial[1]}>
            <div className='ownstudio-button-row ownstudio-plot-controls'>
                <button className='theia-button secondary' onClick={() => this.wholeRun()}>Whole run</button>
                {series.map((channel, index) => <button key={channel.name} className={`theia-button secondary${this.visible[index] === false ? ' os-channel-off' : ''}`}
                    aria-pressed={this.visible[index] !== false} onClick={() => this.toggle(index)}>{channel.name}</button>)}
                <span className='ownstudio-muted'>Drag to zoom · Shift+wheel to pan · cursor values in the legend</span>
            </div>
            <div ref={this.mount} className='ownstudio-uplot' />
        </div>;
    }
}

/**
 * The procedure run in progress or last run: its log, its questions, its records
 * and waveforms. A board record is drawn with its simulation (its "twin", run at
 * the same conditions): requirement bands, simulation and measurement on one
 * time axis, and each case on both targets.
 */
@injectable()
export class ProcedureWidget extends ReactWidget {
    @inject(ProcedureModel) protected readonly model: ProcedureModel;
    @inject(OpenerService) protected readonly opener: OpenerService;
    @inject(FileService) protected readonly files: FileService;
    @inject(MissionService) protected readonly missions: MissionService;
    @inject(CommandService) protected readonly commands: CommandService;
    @inject(SetupService) protected readonly setups: SetupService;

    protected waveforms = new Map<string, Waveform | null>();
    /** V1: each capture record's step as the Control loop sheet predicts it at the record's conditions. */
    protected predictions = new Map<string, PredictedStep | null>();
    protected recordFiles = new Map<string, TestRecord | null>();
    protected numberAnswer = '';
    protected reloadedSimulation = -1;

    @postConstruct()
    protected init(): void {
        this.id = PROCEDURE_WIDGET_ID;
        this.title.label = 'Procedure';
        this.title.caption = 'The procedure run in progress or last run';
        this.title.iconClass = codicon('run');
        this.title.closable = true;
        this.addClass('ownstudio-procedure');
        this.node.tabIndex = 0;
        this.model.onDidChange(() => { this.loadWaveforms(); this.update(); });
        this.loadWaveforms();
        this.update();
    }

    protected override onAfterShow(msg: Message): void {
        super.onAfterShow(msg);
        this.loadWaveforms();
        this.update();
    }

    protected override onActivateRequest(msg: Message): void {
        super.onActivateRequest(msg);
        this.node.focus();
    }

    protected async loadWaveforms(): Promise<void> {
        const run = this.model.current;
        // The simulator record event is emitted while the procedure is still
        // writing it; after done, reread both linked record.json files once.
        if (run?.simulationOf && run.done && run.runId !== this.reloadedSimulation) {
            this.reloadedSimulation = run.runId;
            for (const record of run.records) {
                this.recordFiles.delete(record.path);
                this.waveforms.delete(record.path);
                this.predictions.delete(record.path);
            }
        }
        for (const r of this.model.current?.records ?? []) {
            await this.load(r.path);
            const rec = this.recordFiles.get(r.path);
            if (rec?.twin) {
                await this.load(twinPath(r.path, rec.twin));
            }
        }
    }

    /** record.json and waveform.csv of a record folder, once. */
    protected async load(path: string): Promise<void> {
        if (this.recordFiles.has(path)) {
            return;
        }
        this.recordFiles.set(path, null);
        this.waveforms.set(path, null);
        try {
            this.recordFiles.set(path, JSON.parse((await this.files.read(URI.fromFilePath(`${path}/record.json`))).value));
            const wave = URI.fromFilePath(`${path}/waveform.csv`);
            if (await this.files.exists(wave)) {
                this.waveforms.set(path, parseWaveform((await this.files.read(wave)).value));
            }
        } catch {
            // not written yet, or no waveform for this record
        }
        this.update();
        void this.predict(path);
    }

    /** V1 (Q260): the predicted step at the record's own conditions and gains; nothing when the setup cannot say. */
    protected async predict(path: string): Promise<void> {
        const record = this.recordFiles.get(path);
        const args = predictionArgs(record?.conditions, record?.mission);
        const folder = this.missions.root?.path.fsPath();
        if (!args || !folder || this.predictions.has(path)) {
            return;
        }
        this.predictions.set(path, null);
        try {
            const sheet = await this.setups.runDesignSheet(folder, 'control_loop', args) as ControlLoopSheet;
            if (sheet.step) {
                this.predictions.set(path, sheet.step);
                this.update();
            }
        } catch {
            // a setup without the Control loop sheet, or control.cpp without its two gains: no prediction
        }
    }

    /** A simulator record shown as the twin of a board record of this run: drawn with it, not alone. */
    protected isShownAsTwin(path: string): boolean {
        const run = this.model.current;
        const rec = this.recordFiles.get(path);
        return !!run && !!rec?.twin && rec.target === 'simulator'
            && run.records.some(r => twinPath(path, rec.twin!) === r.path && this.recordFiles.get(r.path)?.target === 'board');
    }

    protected render(): React.ReactNode {
        const run = this.model.current;
        if (!run) {
            return <div className='ownstudio-workbench-body'><h1 className='ownstudio-title'>Procedure</h1>
                <p className='ownstudio-workbench-purpose'>No procedure has run yet. Start one from the Lab.</p></div>;
        }
        const state = !run.done ? 'running…' : run.cancelled ? 'cancelled: nothing was filed' : statusText(run.done.status);
        const where = run.simulationOf ? 'Board and simulation' : `On the ${run.target}`;
        const first = this.recordFiles.get(run.records[0]?.path ?? '');
        return <div className='ownstudio-workbench-body'>
            <h1 className='ownstudio-title'>{run.past ? first?.procedure ?? run.info.title : run.info.title}</h1>
            {run.past
                ? <p className='ownstudio-workbench-purpose'>Filed {first?.date ? new Date(first.date).toLocaleString() : 'earlier'}.{' '}
                    {first?.twin ? 'A board run and its simulation at the same conditions.' : `Run on the ${first?.target ?? run.target}.`}</p>
                : <p className='ownstudio-workbench-purpose'>{where} · started {run.started.toLocaleTimeString()} ·{' '}
                    <b className={run.done && !run.cancelled ? (run.done.status === 0 ? 'os-test-pass' : 'os-test-fail') : ''}>{state}</b>{' '}
                    {!run.done && <button className='theia-button secondary' data-stop-run onClick={() => this.model.stop()}>
                        <span className={codicon('debug-stop')} /> {run.target === 'simulator' ? 'Cancel' : 'Stop'}</button>}</p>}
            {!run.done && !run.past && run.target === 'simulator' && this.renderProgress(run.progress)}
            {run.ask && this.renderAsk(run.ask)}
            {run.done?.error && !run.cancelled && <pre className='ownstudio-problem ownstudio-procedure-log'>{run.done.error}</pre>}
            {run.records.filter(r => !this.isShownAsTwin(r.path)).map(r => this.renderRecord(r.path, r.verdict))}
            {!run.past && <>
                <h2 className='ownstudio-emphasis'>Log</h2>
                <pre className='ownstudio-procedure-log'>{run.log.join('\n') || '…'}</pre></>}
        </div>;
    }

    protected renderVerdict(verdict: string): React.ReactNode {
        if (verdict === 'RECORDED') {
            return <span className='ownstudio-muted'>Recorded</span>;
        }
        return <span className={verdict === 'PASS' || verdict === 'INFO' ? 'os-test-pass' : verdict === 'FAIL' ? 'os-test-fail' : 'os-test-blocked'}>
            {verdict === 'PASS' ? '✓' : verdict === 'FAIL' ? '✗' : verdict === 'INFO' ? 'i' : '–'} {verdict || '…'}</span>;
    }

    protected renderLink(path: string): React.ReactNode {
        return <a href='#' onClick={e => { e.preventDefault(); open(this.opener, URI.fromFilePath(`${path}/record.md`)); }}>
            {path.split(/[\\/]/).slice(-2).join('/')}</a>;
    }

    /** V3 (Q256): a result drawn with a what-if says so before anything else. */
    protected renderWhatIfNotice(rec: TestRecord | undefined, sim: TestRecord | undefined, path: string): React.ReactNode {
        if (!rec) {
            return undefined;
        }
        const text = whatIfNotice(rec, { predicted: !!this.predictions.get(path), simulated: rec.target !== 'board' || !!sim }, sim);
        return text && <p className='ownstudio-what-if-notice' data-what-if-notice>
            <span className={codicon('beaker')} /> {text}</p>;
    }

    protected renderRecord(path: string, verdict: string): React.ReactNode {
        const run = this.model.current;
        const shown = this.recordFiles.get(path);
        if (shown?.target === 'simulator' && shown.twin) {
            // A board run's simulation: show it through its board record, where the two are compared.
            const board = twinPath(path, shown.twin);
            if (this.recordFiles.get(board)?.target === 'board') {
                return this.renderRecord(board, '');
            }
        }
        const rec = shown;
        const twin = rec?.target === 'board' && rec.twin ? twinPath(path, rec.twin) : undefined;
        const sim = twin ? this.recordFiles.get(twin) ?? undefined : undefined;
        return <div key={path} className='ownstudio-card'>
            <div className='ownstudio-card-title'>
                {this.renderVerdict(rec?.verdict ?? verdict)} {this.renderLink(path)}
                {rec?.board?.serial_number && <span className='ownstudio-muted'> · board {rec.board.serial_number}</span>}
            </div>
            {this.renderWhatIfNotice(rec ?? undefined, sim, path)}
            {rec?.conditions && <div className='ownstudio-muted' data-conditions>Conditions: {formatConditions(rec.conditions)}</div>}
            {rec?.target === 'board' && <div className='ownstudio-button-row ownstudio-result-actions'>
                {!twin && run?.done && run.info.targets.includes('simulator') &&
                    <button className='theia-button' data-simulate-record={path} onClick={() => this.model.simulateRecord(path)}>
                        <span className={codicon('play')} /> Simulate at these conditions</button>}
                {!twin && run?.simulationOf === path && !run.done && <span className='ownstudio-muted'>Simulating at these conditions…</span>}
                <button className='theia-button secondary' onClick={() => this.commands.executeCommand(OPEN_PULSIMGUI_COMMAND.id)}>
                    <span className={codicon('circuit-board')} /> Open in PulsimGui</button>
                {rec.report && <button className='theia-button secondary' onClick={() => this.openReport(rec.report!)}>
                    <span className={codicon('report')} /> Report</button>}
            </div>}
            {twin && <div className='ownstudio-muted'>Simulated at the same conditions: {sim ? <>{this.renderVerdict(sim.verdict)} {this.renderLink(twin)}</> : 'reading…'}</div>}
            {rec && typeof rec.conditions?.reference_to_V === 'number'
                ? <>{this.renderStep(rec, path, twin, sim)}{this.renderChecks(rec)}</>
                : twin
                    ? <>{this.renderPlot(this.waveforms.get(path), this.waveforms.get(twin), rec ? rec.cases : [], this.predictions.get(path) ?? undefined)}
                        {rec && this.renderComparison(rec, sim)}</>
                    : <>{this.renderPlot(this.waveforms.get(path), undefined, rec?.cases ?? [], this.predictions.get(path) ?? undefined)}{rec && this.renderMetrics(rec)}</>}
            {this.renderPredictedNote(this.predictions.get(path) ?? undefined, rec)}
            {rec?.target !== 'board' && rec?.report && <div className='ownstudio-button-row'><button className='theia-button secondary' onClick={() => this.openReport(rec.report!)}>
                <span className={codicon('report')} /> Open HTML report</button></div>}
        </div>;
    }

    protected openReport(report: string): void {
        const uri = report.startsWith('/') ? URI.fromFilePath(report) : this.missions.resolve(report);
        if (uri) {
            open(this.opener, uri);
        }
    }

    /** V1: says where the dashed violet curve comes from, and with which gains; never a verdict. */
    protected renderPredictedNote(step: PredictedStep | undefined, record: TestRecord | null | undefined): React.ReactNode {
        if (!step) {
            return undefined;
        }
        const filed = typeof record?.conditions?.kp === 'number' || (!!record?.mission?.commit && !record.mission.dirty);
        const m = step.metrics;
        return <div className='ownstudio-muted' data-predicted-note>
            Predicted (dashed violet): the Control loop sheet's formulas at this run's conditions ({step.v_in_V} V, {step.load_ohm} Ω,
            {' '}{step.from_V} → {step.to_V} V) with Kp {step.kp}, Ti {step.ti_s} s{filed ? '' : ', the gains in control.cpp today'};
            {' '}rise {m.rise_ms === null ? 'not reached' : `${m.rise_ms.toFixed(1)} ms`}, overshoot {m.overshoot_pct.toFixed(1)} %.
        </div>;
    }

    /**
     * V11 (frame 23, Q261): a reference step: the curves, and one table beside them, Predicted / Simulated / Measured;
     * under the curves a sentence only where a difference is larger than the noise. No pass or fail without a requirement.
     */
    protected renderStep(rec: TestRecord, path: string, twin: string | undefined, sim: TestRecord | undefined): React.ReactNode {
        const wave = this.waveforms.get(path), simWave = twin ? this.waveforms.get(twin) : undefined;
        const predicted = this.predictions.get(path) ?? undefined;
        const curve = (w: Waveform | null | undefined): StepCurve | undefined => w && w.t.length > 2
            ? { t: w.t, v: w.v, i: w.series?.find(s => /^I_/.test(s.name))?.values } : undefined;
        const ripple = (r: TestRecord | undefined): RippleCase | undefined => {
            const c = r?.cases.find(x => x.id === 'CAPTURE.ripple');
            return c && { measured: typeof c.measured === 'number' ? c.measured : undefined, reason: c.reason };
        };
        const board = rec.target === 'board';
        const table = stepTable({
            to: rec.conditions!.reference_to_V as number,
            predicted: predicted && { t: predicted.t_s, v: predicted.v_out_V, i: predicted.i_L_A },
            simulated: board ? curve(simWave) : curve(wave),
            measured: board ? curve(wave) : undefined,
            ripple: { simulated: ripple(board ? sim : rec), measured: board ? ripple(rec) : undefined },
        });
        const NAMES: Record<Column, string> = { predicted: 'Predicted', simulated: 'Simulated', measured: 'Measured' };
        return <div className='ownstudio-step-result'>
            <div className='ownstudio-step-curves'>
                {/* #83: the interactive plot stays, the simulation drawn into it, once "Simulate at these conditions" has run. */}
                {wave && wave.t.length > 1 && wave.series?.length
                    ? <InteractiveCapturePlot waveform={wave} simulated={simWave ?? undefined} predicted={predicted} />
                    : this.renderPlot(wave, simWave, rec.cases, predicted)}
                {table.sentences.map(s => <p key={s} className='ownstudio-muted ownstudio-step-sentence' data-step-sentence>{s}</p>)}
            </div>
            <table className='ownstudio-table ownstudio-step-table' data-step-table>
                <thead><tr><th></th>{table.columns.map(c => <th key={c} data-column={c}>{NAMES[c]}</th>)}</tr></thead>
                <tbody>{table.rows.map(row => <tr key={row.id} data-metric={row.id}><td>{row.label}</td>
                    {table.columns.map(c => <td key={c} data-column={c}>{cellText(row, c, c === table.columns.find(x => row.cells[x]?.value !== undefined))}</td>)}</tr>)}</tbody>
            </table>
        </div>;
    }

    /** W4: a sequence's Check blocks, each a value within its tolerance, passed or failed (beside a step's own table). */
    protected renderChecks(record: TestRecord): React.ReactNode {
        const checks = record.cases.filter(c => c.id.startsWith('CHECK.'));
        if (!checks.length) {
            return undefined;
        }
        return <table className='ownstudio-table ownstudio-overlay-table' data-checks><thead><tr><th>Check</th><th>Measured</th><th>Verdict</th></tr></thead>
            <tbody>{checks.map(c => <tr key={c.id} data-check-case={c.id}><td>{c.title}</td>
                <td>{typeof c.measured === 'number' ? Number(c.measured.toPrecision(4)) : '—'} {c.unit ?? ''}</td>
                <td>{this.renderVerdict(c.passed ? 'PASS' : 'FAIL')}</td></tr>)}</tbody></table>;
    }

    protected renderMetrics(record: TestRecord): React.ReactNode {
        if (!record.cases.length) {
            return undefined;
        }
        return <table className='ownstudio-table ownstudio-overlay-table'><thead><tr><th>Metric</th><th>Measured</th><th>Verdict</th></tr></thead>
            <tbody>{record.cases.map(c => <tr key={c.id}><td>{c.title}</td><td>{typeof c.measured === 'number' ? Number(c.measured.toPrecision(4)) : c.measured ?? c.reason ?? '—'} {c.unit ?? ''}</td>
                <td>{this.renderVerdict(c.verdict ?? (c.passed ? 'PASS' : c.passed === false ? 'FAIL' : 'INFO'))}</td></tr>)}</tbody></table>;
    }

    protected renderComparison(board: TestRecord, sim: TestRecord | undefined): React.ReactNode {
        const show = (v: number | string | undefined, unit: string) =>
            v === undefined ? '—' : typeof v === 'number' ? `${Number(v.toPrecision(4))} ${unit}` : v;
        return <table className='ownstudio-table ownstudio-overlay-table'>
            <thead><tr><th>Case</th><th>Criterion</th><th>Simulation</th><th>Board</th><th>Board − simulation</th></tr></thead>
            <tbody>{compareCases(board, sim).map(r => <tr key={r.id}>
                <td><code>{r.id}</code> {r.title}</td>
                <td>{r.criterion}</td>
                <td>{show(r.simulation, r.unit)} {r.simulationVerdict && <span className='ownstudio-muted'>({r.simulationVerdict})</span>}</td>
                <td>{show(r.board, r.unit)} <span className='ownstudio-muted'>({r.boardVerdict})</span></td>
                <td>{r.difference === undefined ? '—' : `${r.difference >= 0 ? '+' : ''}${Number(r.difference.toPrecision(3))} ${r.unit}`}</td>
            </tr>)}</tbody>
        </table>;
    }

    /** F4 (Q175): simulated time over the total, and roughly how long is left. */
    protected renderProgress(progress: ProcedureProgress | undefined): React.ReactNode {
        const fraction = progress?.fraction ?? undefined;
        const text = progress?.stage ?? (fraction !== undefined && progress?.total_s
            ? `Simulated ${((progress.simulated_s ?? 0) * 1e3).toFixed(1)} of ${(progress.total_s * 1e3).toFixed(0)} ms`
              + (progress.left_s ? ` · about ${formatLeft(progress.left_s)} left` : '')
            : 'Starting the simulator…');
        return <div className='ownstudio-sim-progress' data-progress={fraction ?? ''}>
            <div className='ownstudio-sim-progress-bar'><div style={{ width: `${Math.round((fraction ?? 0) * 100)}%` }} /></div>
            <span>{text}</span>
        </div>;
    }

    protected renderAsk(ask: { kind: 'number' | 'confirm'; question: string }): React.ReactNode {
        return <div className='ownstudio-card ownstudio-procedure-ask' role='alertdialog' aria-label='The procedure asks'>
            <div className='ownstudio-card-title'>{ask.question}</div>
            {ask.kind === 'confirm'
                ? <div className='ownstudio-button-row'>
                    <button className='theia-button' onClick={() => this.model.answer(true)}>Yes</button>
                    <button className='theia-button secondary' onClick={() => this.model.answer(false)}>No</button>
                    <button className='theia-button secondary' onClick={() => this.model.answer(null)}>Cancel the procedure</button></div>
                : <div className='ownstudio-button-row'>
                    <input className='theia-input ownstudio-number' aria-label='Answer' value={this.numberAnswer} autoFocus
                        onChange={e => { this.numberAnswer = e.currentTarget.value; this.update(); }}
                        onKeyDown={e => e.key === 'Enter' && this.sendNumber()} />
                    <button className='theia-button' disabled={!Number.isFinite(Number(this.numberAnswer.replace(',', '.'))) || !this.numberAnswer}
                        onClick={() => this.sendNumber()}>OK</button>
                    <button className='theia-button secondary' onClick={() => this.model.answer(null)}>Cancel the procedure</button></div>}
        </div>;
    }

    protected sendNumber(): void {
        const value = Number(this.numberAnswer.replace(',', '.'));
        if (this.numberAnswer && Number.isFinite(value)) {
            this.numberAnswer = '';
            this.model.answer(value);
        }
    }

    /**
     * LOW1 against time. With a simulation: the board's window, the simulation clipped to it
     * (dashed), and the requirement bands of the cases (shaded, each over its own window).
     */
    protected renderPlot(w: Waveform | null | undefined, sim: Waveform | null | undefined, cases: TestRecord['cases'],
        predicted?: PredictedStep): React.ReactNode {
        if (!w || w.t.length < 2) {
            return undefined;
        }
        if (!sim && w.series?.length) {
            return <InteractiveCapturePlot waveform={w} predicted={predicted} />;
        }
        const p = predicted ? { t: w.t, v: predictedAt(predicted, w.t) } : undefined;
        const W = 720, H = 200, left = 48, right = 10, top = 22, bottom = 22;
        const t0 = w.t[0], t1 = w.t[w.t.length - 1];
        const s = sim ? clip(sim, t0, t1) : undefined;
        const bs: Band[] = bands(cases, t0, t1);
        const all = [...w.v, ...(s?.v ?? []), ...(p?.v.filter(Number.isFinite) ?? []), ...bs.flatMap(b => [b.low, b.high])];
        const vmin = Math.min(...all), vmax = Math.max(...all);
        const pad = (vmax - vmin) * 0.05 || 1;
        const lo = vmin - pad, hi = vmax + pad;
        const x = (t: number) => left + (t - t0) / (t1 - t0) * (W - left - right);
        const y = (v: number) => top + (hi - v) / (hi - lo) * (H - top - bottom);
        const line = (u: Waveform) => u.t.map((t, i) => `${x(t).toFixed(1)},${y(u.v[i]).toFixed(1)}`).join(' ');
        const ticksV = [lo, (lo + hi) / 2, hi];
        const ticksT = [t0, ...(t0 < 0 && t1 > 0 ? [0] : [(t0 + t1) / 2]), t1];
        const label = (sim ? 'LOW1: measured on the board (solid), simulated (dashed)' : 'LOW1 voltage (waveform.csv)')
            + (p ? ', predicted (violet, dotted)' : '') + (sim ? ', requirement (shaded)' : '');
        return <svg viewBox={`0 0 ${W} ${H}`} className='ownstudio-bode' role='img' aria-label={label}>
            {bs.map(b => <rect key={b.caseId} x={x(b.t0)} width={Math.max(1, x(b.t1) - x(b.t0))} y={y(b.high)} height={Math.max(1, y(b.low) - y(b.high))}
                className='os-band'><title>{b.label}</title></rect>)}
            {ticksV.map(v => <g key={v}><line x1={left} x2={W - right} y1={y(v)} y2={y(v)} className='os-grid' />
                <text x={left - 4} y={y(v) + 3} textAnchor='end' className='os-axis'>{v.toFixed(2)} V</text></g>)}
            {ticksT.map((t, i) => <text key={t} x={x(t)} y={H - 6} className='os-axis'
                textAnchor={i === 0 ? 'start' : i === ticksT.length - 1 ? 'end' : 'middle'}>{(t * 1e3).toFixed(1)} ms</text>)}
            {/* The measurement first, the simulation on top: a board's sample noise would hide it. */}
            <polyline fill='none' className={sim ? 'os-trace-board os-trace-under' : 'os-trace-board'} strokeWidth='1.2' points={line(w)} />
            {s && s.t.length > 1 && <polyline fill='none' className='os-trace-sim' strokeWidth='2' strokeDasharray='6 3' points={line(s)} />}
            {p && <polyline fill='none' className='os-trace-predicted' strokeWidth='2' strokeDasharray='2 3' data-predicted
                points={line({ t: p.t.filter((_, i) => Number.isFinite(p.v[i])), v: p.v.filter(Number.isFinite) })} />}
            <text x={left + 4} y={14} className='os-axis os-plot-title'>{label}</text>
        </svg>;
    }
}

function formatLeft(seconds: number): string {
    return seconds < 90 ? `${Math.max(1, Math.round(seconds))} s` : `${Math.round(seconds / 60)} min`;
}
