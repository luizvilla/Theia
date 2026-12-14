// SPDX-License-Identifier: LGPL-2.1-only
// Slice 3a, W6 (#92, frames 35-39, Q266, Q291): Calibrate sensors, in the Lab.
//
// 1 choose the sensor: what it needs (a meter, where) and its points, from the canvas;
// 2 wire the meter, then the power dialog (the checklist's and the procedure's own words);
// 3 the points, with the control loop off: the board waits until steady, the person types the meter's value;
// 4 the correction, refused when a point falls off the line or it is more than 25 % from the devicetree's
//   (Core2 #44); stored with the power off;
// 5 the witness check: read back, the board restarted, a new point (the power dialog asked again).
// A failed check puts the old values back. The board's interface is W9's Sensors/<name> group.
import * as React from '@theia/core/shared/react';
import { inject, injectable, postConstruct } from '@theia/core/shared/inversify';
import { CommandContribution, CommandRegistry } from '@theia/core/lib/common';
import { ApplicationShell, ConfirmDialog, WidgetManager, codicon } from '@theia/core/lib/browser';
import { ReactWidget } from '@theia/core/lib/browser/widgets/react-widget';
import { BoardService } from '../common/board-protocol.js';
import {
    CalibrationEvent, CalibrationPlan, CalibrationRow, SensorNode, WitnessCheck, calibrationInfo, failedSentence, number,
    offsetOnlyLines, originSentence, powerDialog, readBackCheck, restartCheck, storeDialog, witnessCheck,
} from '../common/calibration.js';
import { BoardModel } from './board-model.js';
import { MissionService } from './mission-service.js';
import { ProcedureModel, ProcedureRun } from './procedure-model.js';

export const CALIBRATION_WIDGET_ID = 'ownstudio.calibration';
export const OPEN_CALIBRATION_COMMAND = { id: 'ownstudio.calibration.open', category: 'OwnStudio', label: 'Calibrate Sensors' };
const STEPS = ['Choose', 'Wire the meter', 'Points', 'Store', 'Witness check'];

type Correction = Extract<CalibrationEvent, { stage: 'correction' }>;
type Witness = Extract<CalibrationEvent, { stage: 'witness' }>;
type Asking = Extract<CalibrationEvent, { stage: 'asking' }>;

@injectable()
export class CalibrationWidget extends ReactWidget {
    @inject(BoardService) protected readonly service: BoardService;
    @inject(BoardModel) protected readonly board: BoardModel;
    @inject(MissionService) protected readonly missions: MissionService;
    @inject(ProcedureModel) protected readonly procedures: ProcedureModel;

    protected plan: CalibrationPlan | undefined;
    protected chosen = 'V1_LOW';
    protected step = 0;
    protected problem: string | undefined;
    protected busy = false;
    /** The points run and the witness run, as ProcedureModel keeps them. */
    protected pointsRun: ProcedureRun | undefined;
    protected witnessRun: ProcedureRun | undefined;
    /** What the person typed at each point (the run's events carry the board's side). */
    protected typed: Record<number, number> = {};
    protected draft = '';
    protected correction: Correction | undefined;
    /** The sensor as the board had it before the store: what a failed check puts back. */
    protected previous: SensorNode | undefined;
    protected checks: WitnessCheck[] = [];
    protected failed: string | undefined;
    protected finished = false;

    @postConstruct()
    protected init(): void {
        this.id = CALIBRATION_WIDGET_ID;
        this.title.label = 'Calibrate sensors';
        this.title.caption = 'Calibrate the board\'s sensors against your meter';
        this.title.iconClass = codicon('symbol-ruler');
        this.title.closable = true;
        this.addClass('ownstudio-workbench');
        this.addClass('ownstudio-calibration');
        this.toDispose.push(this.procedures.onDidChange(() => this.follow()));
        this.toDispose.push(this.board.onDidChange(() => { if (!this.plan?.sensors.some(s => s.board) && this.board.link) { void this.refresh(); } this.update(); }));
        void this.refresh();
    }

    protected get row(): CalibrationRow | undefined {
        return this.plan?.sensors.find(s => s.sensor === this.chosen);
    }

    async refresh(): Promise<void> {
        const folder = this.missions.root?.path.fsPath();
        if (!folder) {
            return;
        }
        try {
            this.plan = await this.service.calibrationPlan(folder);
        } catch (error) {
            this.problem = message(error);
        }
        this.update();
    }

    /** The runs move the steps on: asks, the correction, the witness point, an end without them. */
    protected follow(): void {
        const run = this.pointsRun;
        if (this.step === 2 && run?.done && !this.procedures.boardRun) {
            const correction = run.calibration?.find((e): e is Correction => e.stage === 'correction');
            if (correction) {
                this.correction = correction;
                this.step = 3;
            } else {
                this.problem = run.done.error ? `The points stopped: ${run.done.error.split('\n')[0]}` : 'The points stopped before the third: nothing to store.';
                this.step = 1;
            }
        }
        const witness = this.witnessRun;
        if (this.step === 4 && witness?.done && !this.procedures.boardRun && this.checks.length === 2) {
            const result = witness.calibration?.find((e): e is Witness => e.stage === 'witness');
            const check = witnessCheck(this.row?.witness ?? 0, result?.point, result ? result.ok : false, result?.tolerance_V ?? this.correction?.tolerance_V);
            if (!result) {
                check.found = witness.done.error ? `stopped: ${witness.done.error.split('\n')[0]}` : 'stopped';
            }
            this.checks = [...this.checks, check];
            void (check.ok ? this.finish() : this.restore(check));
        }
        this.update();
    }

    protected start(): void {
        this.step = 1;
        this.problem = undefined;
        this.reset();
        this.update();
    }

    protected reset(): void {
        this.pointsRun = this.witnessRun = this.correction = this.previous = this.failed = undefined;
        this.typed = {};
        this.checks = [];
        this.finished = false;
    }

    /** Frame 36: the checklist and the power dialog, then the points run. */
    protected async runPoints(): Promise<void> {
        const row = this.row;
        if (!row) {
            return;
        }
        this.previous = row.board;
        this.typed = {};
        const ok = await this.procedures.run(calibrationInfo(row), 'board', undefined, {
            options: { sensor: row.sensor, phase: 'points' }, monitored: [row.object],
            dialog: checklist => powerDialog(row, 'points', checklist),
        });
        if (!ok) {
            this.problem = this.procedures.problem;
            this.update();
            return;
        }
        this.pointsRun = this.procedures.boardRun;
        this.problem = undefined;
        this.step = 2;
        this.update();
    }

    protected async answer(run: ProcedureRun, value: number | boolean): Promise<void> {
        const asking = this.asking(run);
        if (typeof value === 'number' && asking) {
            this.typed = { ...this.typed, [asking.point]: value };
        }
        this.draft = '';
        await this.procedures.answer(value, run);
    }

    protected asking(run: ProcedureRun | undefined): Asking | undefined {
        return [...run?.calibration ?? []].reverse().find((e): e is Asking => e.stage === 'asking');
    }

    /** The bridge has the board back once the run's process has ended and the link is open again. */
    protected async linked(): Promise<void> {
        for (let i = 0; i < 100 && !this.board.link; i++) {
            await new Promise(resolve => setTimeout(resolve, 100));
        }
    }

    /** Frame 38: store with the power off, then frame 39's first two checks. */
    protected async store(): Promise<void> {
        const row = this.row;
        const correction = this.correction;
        if (!row || !correction || correction.refused) {
            return;
        }
        if (!await new ConfirmDialog(storeDialog(row)).open()) {
            return;     // nothing stored: the board stays as it was
        }
        this.busy = true;
        this.update();
        try {
            await this.linked();
            const node = await this.service.sensorStore(row.sensor, correction.gain, correction.offset);
            this.step = 4;
            const readBack = readBackCheck(correction.gain, correction.offset, node);
            this.checks = [readBack];
            this.update();
            if (!readBack.ok) {
                await this.restore(readBack);
                return;
            }
            await this.restartAndCheck(row, correction, readBack);
        } catch (error) {
            this.problem = message(error);
        } finally {
            this.busy = false;
            this.update();
        }
    }

    /** The second check: the board restarted (Core applies a stored calibration at boot) uses the stored values. */
    protected async restartAndCheck(row: CalibrationRow, correction: Correction, readBack: WitnessCheck): Promise<void> {
        const sensors = await this.service.boardRestart();
        const restarted = restartCheck(correction.gain, correction.offset, sensors[row.sensor]);
        this.checks = [readBack, restarted];
        if (!restarted.ok) {
            await this.restore(restarted);
            return;
        }
        await this.refresh();
    }

    /** W10's bench session: a restart that failed (the link lost) after a good read-back can be tried again. */
    protected async retryRestart(): Promise<void> {
        const row = this.row, correction = this.correction, readBack = this.checks[0];
        if (!row || !correction || !readBack?.ok) {
            return;
        }
        this.busy = true;
        this.problem = undefined;
        this.update();
        try {
            await this.restartAndCheck(row, correction, readBack);
        } catch (error) {
            this.problem = message(error);
        } finally {
            this.busy = false;
            this.update();
        }
    }

    /** Frame 39's third check: a point not used for the fit, with the power dialog asked again. */
    protected async runWitness(): Promise<void> {
        const row = this.row;
        if (!row) {
            return;
        }
        const ok = await this.procedures.run(calibrationInfo(row), 'board', undefined, {
            options: { sensor: row.sensor, phase: 'witness', witness: row.witness ?? 0 }, monitored: [row.object],
            dialog: checklist => powerDialog(row, 'witness', checklist),
        });
        if (!ok) {
            this.problem = this.procedures.problem;
            this.update();
            return;
        }
        this.witnessRun = this.procedures.boardRun;
        this.problem = undefined;
        this.update();
    }

    protected async finish(): Promise<void> {
        this.finished = true;
        await this.linked();
        await this.refresh();
    }

    /** A failed check: the old values back on the board (stored again, or the stored one erased), used from its restart. */
    protected async restore(check: WitnessCheck): Promise<void> {
        const row = this.row;
        if (!row || !this.previous) {
            return;
        }
        this.busy = true;
        this.update();
        try {
            await this.linked();
            await this.service.sensorRestore(row.sensor, this.previous);
            await this.service.boardRestart();
            this.failed = failedSentence(check, row.label);
            await this.refresh();
        } catch (error) {
            this.problem = `The check "${check.name}" failed, and the old values could not be put back: ${message(error)}`;
        } finally {
            this.busy = false;
            this.update();
        }
    }

    // Rendering --------------------------------------------------------------------------------

    protected render(): React.ReactNode {
        const row = this.row;
        return <div className='ownstudio-calibration-body' data-cal-step={this.step}>
            <div className='ownstudio-calibration-main'>
                <h3>Calibrate sensors{this.step > 0 && row ? ` · ${row.label}` : ''}</h3>
                <ol className='ownstudio-calibration-steps'>{STEPS.map((name, i) =>
                    <li key={name} className={i === this.step ? 'ownstudio-current' : i < this.step ? 'ownstudio-done' : ''}>{name}</li>)}</ol>
                {this.problem && <p className='ownstudio-refused' data-cal-problem>{this.problem}</p>}
                {this.step === 0 && this.renderChoose()}
                {this.step === 1 && row && this.renderWire(row)}
                {this.step === 2 && row && this.renderPoints(row)}
                {this.step === 3 && row && this.renderCorrection(row)}
                {this.step === 4 && row && this.renderWitness(row)}
            </div>
            {row && this.renderInspector(row)}
        </div>;
    }

    protected renderChoose(): React.ReactNode {
        const plan = this.plan;
        if (!plan) {
            return <p className='ownstudio-muted'>Reading the board's sensors…</p>;
        }
        const row = this.row;
        return <>
            {plan.problem && <p className='ownstudio-muted' data-cal-plan-problem>{plan.problem}</p>}
            <table className='ownstudio-calibration-table'>
                <thead><tr><th>Sensor</th><th>You need</th><th>Points</th></tr></thead>
                <tbody>{plan.sensors.map(s => {
                    const can = !!s.points && !!s.board;
                    return <tr key={s.sensor} data-cal-sensor={s.sensor} data-offered={can} className={can ? '' : 'ownstudio-muted'}>
                        <td><label><input type='radio' name='ownstudio-cal-sensor' disabled={!can} checked={s.sensor === this.chosen}
                            onChange={() => { this.chosen = s.sensor; this.update(); }} /> {s.label} · {originSentence(s.board).replace('Core defaults, ', '')}</label></td>
                        <td>{s.meter}</td>
                        <td>{s.points ? `${s.kind === 'voltage' ? 'power on' : ''} · ${s.points.map(v => number(v)).join(', ')} V` : s.reason}</td>
                    </tr>;
                })}</tbody>
            </table>
            <p className='ownstudio-muted'>One meter: one sensor at a time. The points come from the canvas{row?.load ? `: ${row.load}` : ''}.</p>
            <button className='theia-button' data-cal-start disabled={!row?.points || !row.board} onClick={() => this.start()}>
                Start calibration</button>
        </>;
    }

    protected renderWire(row: CalibrationRow): React.ReactNode {
        const busy = this.procedures.busySentence('board');
        return <>
            <p data-cal-wire>Put your voltmeter across {row.port} (red on +, black on −), on a range above {number(Math.max(...row.points ?? [0]))} V. Then Run.</p>
            <p className='ownstudio-muted'>The control loop is off during the points: with it on, the board would regulate to its own wrong reading and
                the meter would see the error instead of the board. OwnStudio cannot see a meter without a driver: Run is your confirmation that it is in place.</p>
            <div className='ownstudio-calibration-actions'>
                <button className='theia-button secondary' onClick={() => { this.step = 0; this.update(); }}>Back</button>
                <button className='theia-button' data-cal-run disabled={!!busy} title={busy} onClick={() => void this.runPoints()}>Run on the board</button>
            </div>
        </>;
    }

    protected pointRows(row: CalibrationRow, run: ProcedureRun | undefined, correction?: Correction): React.ReactNode {
        const events = run?.calibration ?? [];
        return <table className='ownstudio-calibration-table' data-cal-points>
            <thead><tr><th>Point</th><th>Duty set</th><th>Your meter</th><th>Board reads</th><th>Error</th></tr></thead>
            <tbody>{(row.points ?? []).map((volts, i) => {
                const index = i + 1;
                const point = correction?.points[i];
                const asked = [...events].reverse().find((e): e is Asking => e.stage === 'asking' && e.point === index);
                const settling = events.find(e => e.stage === 'settling' && e.point === index) as { duty: number } | undefined;
                const meter = point?.meter ?? this.typed[index];
                const board = point?.board ?? asked?.board;
                const after = correction?.after[i];
                return <tr key={volts} data-cal-point={index}>
                    <td>{index} · {number(volts)} V</td>
                    <td>{(point?.duty ?? settling?.duty)?.toFixed(3) ?? '—'}</td>
                    <td data-cal-meter-value>{meter !== undefined ? `${number(meter)} V` : '—'}</td>
                    <td data-cal-board-value>{board === undefined ? '—' : after !== undefined ? `${board.toFixed(2)} → ${after.toFixed(2)} V` : `${board.toFixed(2)} V`}</td>
                    <td>{meter === undefined || board === undefined ? '' : `${signed((after ?? board) - meter)} V`}</td>
                </tr>;
            })}</tbody>
        </table>;
    }

    protected renderPoints(row: CalibrationRow): React.ReactNode {
        const run = this.pointsRun;
        const ask = run?.ask;
        const asking = this.asking(run);
        const settling = [...run?.calibration ?? []].reverse()[0];
        return <>
            {this.pointRows(row, run)}
            {ask?.kind === 'number' && run && <div className='ownstudio-calibration-ask' data-cal-ask='number'>
                <p>{ask.question}{asking?.board !== undefined ? ` The board reads ${asking.board.toFixed(2)} V, steady for 2 s.` : ''}</p>
                <input className='theia-input' data-cal-meter value={this.draft} autoFocus placeholder='V'
                    onChange={e => { this.draft = e.target.value; this.update(); }}
                    onKeyDown={e => e.key === 'Enter' && this.typedNumber() !== undefined && void this.answer(run, this.typedNumber()!)} />
                <button className='theia-button' data-cal-next disabled={this.typedNumber() === undefined}
                    onClick={() => void this.answer(run, this.typedNumber()!)}>{asking && asking.point < asking.of ? 'Next point' : 'Last point'}</button>
            </div>}
            {ask?.kind === 'confirm' && run && <div className='ownstudio-calibration-ask' data-cal-ask='confirm'>
                <p>{ask.question}</p>
                <button className='theia-button secondary' data-cal-retype onClick={() => void this.answer(run, false)}>Type it again</button>
                <button className='theia-button' data-cal-keep onClick={() => void this.answer(run, true)}>Keep it</button>
            </div>}
            {!ask && settling?.stage === 'settling' && <p className='ownstudio-muted' data-cal-settling>Point {settling.point}: duty {settling.duty.toFixed(3)}, waiting until {row.label} is steady (its average moves less than 0.02 V in a second)…</p>}
            {run && !run.done && <button className='theia-button secondary' data-cal-stop onClick={() => void this.procedures.stop(run)}>Stop</button>}
        </>;
    }

    protected typedNumber(): number | undefined {
        const value = Number(this.draft.trim().replace(',', '.').replace('−', '-'));
        return this.draft.trim() && Number.isFinite(value) ? value : undefined;
    }

    protected renderCorrection(row: CalibrationRow): React.ReactNode {
        const c = this.correction!;
        return <>
            {this.pointRows(row, this.pointsRun, c)}
            <p data-cal-correction>Gain {number(c.before.gain)} → {number(c.gain)} · offset {number(c.before.offset)} → {number(c.offset)} ·
                worst point after the correction {c.worst_V.toFixed(2)} V. The power is off.</p>
            {c.offset_only && c.span_counts !== undefined && <div className='ownstudio-message' data-cal-offset-only>
                {offsetOnlyLines(c.span_counts).map(line => <div key={line}>{line}</div>)}</div>}
            {c.refused
                ? <><p className='ownstudio-refused' data-cal-refused>Refused: {c.refused}.</p>
                    <button className='theia-button' data-cal-again onClick={() => this.start()}>Calibrate again</button></>
                : <div className='ownstudio-calibration-actions'>
                    <button className='theia-button secondary' onClick={() => this.start()}>Calibrate again</button>
                    <button className='theia-button' data-cal-store disabled={this.busy} onClick={() => void this.store()}>Store on the board…</button>
                </div>}
            <p className='ownstudio-muted'>Three points for two numbers: the third shows the sensor is straight. Nothing is stored until you say so:
                closing keeps the board as it was.</p>
        </>;
    }

    protected renderWitness(row: CalibrationRow): React.ReactNode {
        const run = this.witnessRun;
        const ask = run?.ask;
        const pending = this.checks.length === 2 && !this.failed && !run;
        const rows = this.checks.length < 3 && !this.failed ? [...this.checks, witnessCheck(row.witness ?? 0, undefined, undefined, this.correction?.tolerance_V)] : this.checks;
        return <>
            <table className='ownstudio-calibration-table' data-cal-checks>
                <thead><tr><th>Check</th><th>Expected</th><th>Found</th><th></th></tr></thead>
                <tbody>{rows.map((check, i) => <tr key={i} data-cal-check={['readback', 'restart', 'witness'][i]} data-ok={check.ok === undefined ? '' : String(check.ok)}>
                    <td>{check.name}</td><td>{check.expected}</td><td>{check.found}</td>
                    <td>{check.ok === undefined ? '' : check.ok ? '✓' : '✗'}</td>
                </tr>)}</tbody>
            </table>
            {this.busy && <p className='ownstudio-muted'>Working with the board: keep the USB cable in…</p>}
            {this.problem && !this.busy && this.checks.length === 1 && this.checks[0].ok && <div className='ownstudio-calibration-ask'>
                <p>The values are stored; the restart that checks them did not finish.</p>
                <button className='theia-button' data-cal-restart-again onClick={() => void this.retryRestart()}>Restart the board again</button>
            </div>}
            {pending && <div className='ownstudio-calibration-ask'>
                <p>Keep your voltmeter across {row.port}. The witness point, {number(row.witness ?? 0)} V, was not used for the fit: it needs the power on again.</p>
                <button className='theia-button' data-cal-witness-run disabled={this.busy} onClick={() => void this.runWitness()}>Run the witness point</button>
            </div>}
            {ask?.kind === 'number' && run && <div className='ownstudio-calibration-ask' data-cal-ask='number'>
                <p>{ask.question}</p>
                <input className='theia-input' data-cal-meter value={this.draft} autoFocus placeholder='V'
                    onChange={e => { this.draft = e.target.value; this.update(); }}
                    onKeyDown={e => e.key === 'Enter' && this.typedNumber() !== undefined && void this.answer(run, this.typedNumber()!)} />
                <button className='theia-button' data-cal-next disabled={this.typedNumber() === undefined}
                    onClick={() => void this.answer(run, this.typedNumber()!)}>Check</button>
            </div>}
            {ask?.kind === 'confirm' && run && <div className='ownstudio-calibration-ask' data-cal-ask='confirm'>
                <p>{ask.question}</p>
                <button className='theia-button secondary' data-cal-retype onClick={() => void this.answer(run, false)}>Type it again</button>
                <button className='theia-button' data-cal-keep onClick={() => void this.answer(run, true)}>Keep it</button>
            </div>}
            {this.failed && <><p className='ownstudio-refused' data-cal-failed>{this.failed}</p>
                <button className='theia-button' data-cal-again onClick={() => { this.step = 0; this.reset(); this.update(); }}>Back to the sensors</button></>}
            {this.finished && <><p data-cal-finished>{row.label} is calibrated and its witness check passed. The run's record keeps the points, the old and the new values.</p>
                <button className='theia-button secondary' data-cal-again onClick={() => { this.step = 0; this.reset(); this.update(); }}>Back to the sensors</button></>}
        </>;
    }

    /** Frames 35, 38, 39: the sensor as the board has it, beside the steps. */
    protected renderInspector(row: CalibrationRow): React.ReactNode {
        const node = row.board;
        const c = this.correction;
        return <div className='ownstudio-calibration-inspector' data-cal-inspector>
            <div className='ownstudio-panel-head'>Inspector · {row.label}</div>
            {node ? <>
                <p>Correction now<br /><b data-cal-now>gain {number(node.rGain)} · offset {number(node.rOffset)}</b></p>
                {c && !c.refused && this.step >= 3 && !this.finished && !this.failed
                    && <p>New<br /><b>gain {number(c.gain)} · offset {number(c.offset)}</b></p>}
                <p>Origin<br /><b data-cal-origin>{originSentence(node)}{this.finished ? ', witness ✓' : ''}</b></p>
                <p className='ownstudio-muted' data-cal-status>{node.rStatus}. The devicetree's: gain {number(node.rDefaultGain)} · offset {number(node.rDefaultOffset)}.</p>
            </> : <p className='ownstudio-muted'>{this.plan?.problem ?? 'Not read from the board.'}</p>}
            <p className='ownstudio-muted'>Calibration belongs to the board: it is stored on the board and follows it to any setup.</p>
        </div>;
    }
}

function message(error: unknown): string {
    return error instanceof Error ? error.message.replace(/^Error: /, '') : String(error);
}

function signed(value: number): string {
    const shown = Math.abs(value).toFixed(2);
    return `${value >= 0 || shown === '0.00' ? '+' : '−'}${shown}`;
}

@injectable()
export class CalibrationContribution implements CommandContribution {
    @inject(WidgetManager) protected readonly widgets: WidgetManager;
    @inject(ApplicationShell) protected readonly shell: ApplicationShell;

    registerCommands(registry: CommandRegistry): void {
        registry.registerCommand(OPEN_CALIBRATION_COMMAND, { execute: () => this.open() });
    }

    async open(): Promise<void> {
        const widget = await this.widgets.getOrCreateWidget(CALIBRATION_WIDGET_ID);
        if (!widget.isAttached) {
            await this.shell.addWidget(widget, { area: 'main' });
        }
        await this.shell.activateWidget(widget.id);
    }
}
