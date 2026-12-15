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
import { Message } from '@theia/core/shared/@lumino/messaging';
import { ReactWidget } from '@theia/core/lib/browser/widgets/react-widget';
import { BoardService } from '../common/board-protocol.js';
import {
    CalibrationEvent, CalibrationPlan, CalibrationRow, CheckCase, SensorNode, WitnessCheck, calibrationInfo, failedSentence, number,
    offsetOnlyLines, originSentence, powerDialog, readBackCheck, restartCheck, storeDialog, witnessCheck,
} from '../common/calibration.js';
import { messageLines } from '../common/message-lines.js';
import { BoardModel } from './board-model.js';
import { MissionService } from './mission-service.js';
import { ProcedureModel, ProcedureRun } from './procedure-model.js';

export const CALIBRATION_WIDGET_ID = 'ownstudio.calibration';
export const OPEN_CALIBRATION_COMMAND = { id: 'ownstudio.calibration.open', category: 'OwnStudio', label: 'Calibrate Sensors' };
// W15 (#117, frames 35-39 redrawn): each step in a few short lines that fit without scrolling at 1280×720; the rest on hover.
const STEPS = ['Choose', 'Wire', 'Points', 'Store', 'Check'];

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

    /** W15 (ADR 0039): while this tab is shown, the Lab's experiment checklist checks the chosen sensor's needs. */
    protected syncFocus(): void {
        const row = this.row;
        this.procedures.focus(this.isVisible && row?.points && row.board ? calibrationInfo(row) : undefined, () => this.runFromLab());
    }

    /** The Lab's Run on the board, while this tab is shown: the step that runs on the board. */
    protected runFromLab(): void {
        if (this.step === 0) {
            this.start();
        } else if (this.step === 1) {
            void this.runPoints();
        }
    }

    protected override onAfterShow(msg: Message): void {
        super.onAfterShow(msg);
        this.syncFocus();
    }

    protected override onAfterHide(msg: Message): void {
        super.onAfterHide(msg);
        this.syncFocus();
    }

    override dispose(): void {
        this.procedures.focus(undefined);
        super.dispose();
    }

    /** W18 (#122): chosen from outside (a tile in the Inspector): only while the sensors are shown and nothing runs,
     *  and only a sensor the board offers (or before the board's sensors are read). */
    pick(sensor: string): void {
        const row = this.plan?.sensors.find(s => s.sensor === sensor);
        if (this.step === 0 && !this.procedures.boardRun && (!this.plan || (row?.points && row.board))) {
            this.choose(sensor);
        }
    }

    protected choose(sensor: string): void {
        this.chosen = sensor;
        this.syncFocus();
        this.update();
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
        this.syncFocus();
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
        if (this.step === 4 && witness?.done && !this.procedures.boardRun && !this.procedures.boardLinkReturning && this.checks.length === 2) {
            const result = witness.calibration?.find((e): e is Witness => e.stage === 'witness');
            const check = witnessCheck(this.row?.witness ?? 0, result?.point, result ? result.ok : false, result?.tolerance_V ?? this.correction?.tolerance_V);
            if (!result) {
                check.found = witness.done.error ? `stopped: ${witness.done.error.split('\n')[0]}` : 'stopped';
                check.cases = [{ value: '—', ok: false }, { value: 'stopped', ok: false }];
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
            dialog: (_checklist, _board, readings) => powerDialog(row, 'points', readings),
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
        for (let i = 0; i < 100 && (!this.board.link || this.procedures.boardLinkReturning); i++) {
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
            dialog: (_checklist, _board, readings) => powerDialog(row, 'witness', readings),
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
                {this.problem && <div className='ownstudio-refused ownstudio-message' data-cal-problem>{lines(this.problem)}</div>}
                {this.step === 0 && this.renderChoose()}
                {this.step === 1 && row && this.renderWire(row)}
                {this.step === 2 && row && this.renderPoints(row)}
                {this.step === 3 && row && this.renderCorrection(row)}
                {this.step === 4 && row && this.renderWitness(row)}
            </div>
            {row && this.renderInspector(row)}
        </div>;
    }

    /** Frame 35: the board's sensors as a gallery of buttons; the ones not offered grey, why on hover; the chosen outlined. */
    protected renderChoose(): React.ReactNode {
        const plan = this.plan;
        if (!plan) {
            return <p className='ownstudio-muted'>Reading the board's sensors…</p>;
        }
        const row = this.row;
        const sensors = [...plan.sensors].sort((a, b) => (a.kind === 'voltage' ? 0 : 1) - (b.kind === 'voltage' ? 0 : 1));
        return <>
            {plan.problem && <p className='ownstudio-muted' data-cal-plan-problem title={plan.problem}>{messageLines(plan.problem)[0]}</p>}
            <div className='ownstudio-calibration-gallery'>{sensors.map(s => {
                const can = !!s.points && !!s.board;
                const hover = can
                    ? `${capital(s.meter)}.\nPoints ${s.points!.map(v => number(v)).join(', ')} V.\n${capital(originSentence(s.board))}.`
                    : `${capital(s.reason ?? (s.board ? 'not offered yet' : 'not read from the board'))}.`;
                return <button key={s.sensor} data-cal-sensor={s.sensor} data-offered={can} data-cal-hover={hover} title={hover} disabled={!can}
                    className={`ownstudio-calibration-sensor${s.sensor === this.chosen ? ' ownstudio-selected' : ''}`}
                    onClick={() => can && this.choose(s.sensor)}>{s.label}</button>;
            })}</div>
            <div className='ownstudio-calibration-actions'>
                <button className='theia-button' data-cal-start disabled={!row?.points || !row.board} onClick={() => this.start()}>Next</button>
            </div>
        </>;
    }

    /** Frame 36: what to wire in one line, why the loop is off in one more; Switch on asks the power dialog. */
    protected renderWire(row: CalibrationRow): React.ReactNode {
        const busy = this.procedures.busySentence('board');
        const top = number(Math.max(...row.points ?? [0]));
        return <>
            <p data-cal-wire title={`Red on +, black on −, on a range above ${top} V.\nOwnStudio cannot see a meter without a driver: Switch on is your confirmation that it is in place.`}>
                Put your {row.kind === 'voltage' ? 'voltmeter across' : 'ammeter in series with'} {row.port}.</p>
            <p className='ownstudio-muted' title="With the control loop on, the board would regulate to its own wrong reading, and the meter would see the error instead of the board.">
                The control loop stays off: the duty is set directly.</p>
            <div className='ownstudio-calibration-actions'>
                <button className='theia-button secondary' onClick={() => { this.step = 0; this.update(); }}>Back</button>
                <button className='theia-button' data-cal-run disabled={!!busy} title={busy} onClick={() => void this.runPoints()}>Switch on</button>
            </div>
        </>;
    }

    protected pointRows(row: CalibrationRow, run: ProcedureRun | undefined, correction?: Correction): React.ReactNode {
        const events = run?.calibration ?? [];
        return <table className='ownstudio-calibration-table' data-cal-points>
            <thead><tr><th>Point</th><th>Duty</th><th>Your meter</th><th>Board</th><th>Error</th></tr></thead>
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
                    <td data-cal-board-value title={after !== undefined && board !== undefined ? `${board.toFixed(2)} V before the correction` : undefined}>
                        {board === undefined ? '—' : `${(after ?? board).toFixed(2)} V`}</td>
                    <td>{meter === undefined || board === undefined ? '' : `${signed((after ?? board) - meter)} V`}</td>
                </tr>;
            })}</tbody>
        </table>;
    }

    /** The meter's value typed at a point (frame 37), or at the witness point (frame 39), with Stop beside. */
    protected renderAsk(row: CalibrationRow, run: ProcedureRun, next: string): React.ReactNode {
        const ask = run.ask;
        const asking = this.asking(run);
        const stop = !run.done && <button className='theia-button secondary ownstudio-calibration-stop' data-cal-stop
            onClick={() => void this.procedures.stop(run)}>Stop</button>;
        if (ask?.kind === 'number') {
            return <div className='ownstudio-calibration-ask' data-cal-ask='number' data-cal-question={ask.question}
                data-cal-board-reads={asking?.board} title={ask.question}>
                {asking && <b data-cal-point-asked={asking.point}>Point {asking.point} · about {number(asking.volts)} V</b>}
                <span>Your meter {row.kind === 'voltage' ? 'across' : 'in series with'} {row.port}:</span>
                <input className='theia-input' data-cal-meter value={this.draft} autoFocus placeholder='V'
                    onChange={e => { this.draft = e.target.value; this.update(); }}
                    onKeyDown={e => e.key === 'Enter' && this.typedNumber() !== undefined && void this.answer(run, this.typedNumber()!)} />
                <button className='theia-button' data-cal-next disabled={this.typedNumber() === undefined}
                    onClick={() => void this.answer(run, this.typedNumber()!)}>{next}</button>
                {stop}
            </div>;
        }
        if (ask?.kind === 'confirm') {
            return <div className='ownstudio-calibration-ask' data-cal-ask='confirm' data-cal-question={ask.question}>
                <div className='ownstudio-message'>{lines(ask.question)}</div>
                <button className='theia-button secondary' data-cal-retype onClick={() => void this.answer(run, false)}>Type it again</button>
                <button className='theia-button' data-cal-keep onClick={() => void this.answer(run, true)}>Keep it</button>
                {stop}
            </div>;
        }
        const settling = [...run.calibration ?? []].reverse()[0];
        return <div className='ownstudio-calibration-actions'>
            {settling?.stage === 'settling' && <span className='ownstudio-muted' data-cal-settling
                title={`Duty ${settling.duty.toFixed(3)}. Steady: its average moves less than 0.02 V in a second.`}>
                Point {settling.point} · waiting until {row.label} is steady…</span>}
            {stop}
        </div>;
    }

    /** Frame 37: the points in a table, the point's question in one line with Stop beside Next point. */
    protected renderPoints(row: CalibrationRow): React.ReactNode {
        const run = this.pointsRun;
        const asking = this.asking(run);
        return <>
            {this.pointRows(row, run)}
            {run && this.renderAsk(row, run, asking && asking.point < asking.of ? 'Next point' : 'Last point')}
        </>;
    }

    protected typedNumber(): number | undefined {
        const value = Number(this.draft.trim().replace(',', '.').replace('−', '-'));
        return this.draft.trim() && Number.isFinite(value) ? value : undefined;
    }

    /** Frame 38: the points, the gain before and after and the worst point in one line; Store asks first. */
    protected renderCorrection(row: CalibrationRow): React.ReactNode {
        const c = this.correction!;
        return <>
            {this.pointRows(row, this.pointsRun, c)}
            <p data-cal-correction data-cal-offset={`${number(c.before.offset)} → ${number(c.offset)}`}
                title={`Offset ${number(c.before.offset)} → ${number(c.offset)}.\nThe power is off.\nThree points for two numbers: the third shows the sensor is straight.\nNothing is stored until you say so: closing keeps the board as it was.`}>
                Gain {number(c.before.gain)} → {number(c.gain)} · worst point {c.worst_V.toFixed(2)} V.</p>
            {c.offset_only && c.span_counts !== undefined && <div className='ownstudio-message' data-cal-offset-only>
                {offsetOnlyLines(c.span_counts).map(line => <div key={line}>{line}</div>)}</div>}
            {c.refused
                ? <div className='ownstudio-calibration-actions'>
                    <span className='ownstudio-refused' data-cal-refused title={`Refused: ${c.refused}.\nNothing is stored.`}>Refused: {c.refused.split(':')[0]}.</span>
                    <button className='theia-button' data-cal-again onClick={() => this.start()}>Calibrate again</button></div>
                : <div className='ownstudio-calibration-actions'>
                    <button className='theia-button secondary' onClick={() => this.start()}>Calibrate again</button>
                    <button className='theia-button' data-cal-store disabled={this.busy} onClick={() => void this.store()}>Store on the board</button>
                </div>}
        </>;
    }

    /** Frame 39: the check as cases, green when each passes and red when not; the meaning of each on hover. */
    protected renderWitness(row: CalibrationRow): React.ReactNode {
        const run = this.witnessRun;
        const pending = this.checks.length === 2 && !this.failed && !run;
        const tolerance = (this.correction?.tolerance_V ?? 0.05).toFixed(2);
        const shown = [0, 1, 2].map(i => this.checks[i] ?? (i === 2 && !this.failed
            ? witnessCheck(row.witness ?? 0, undefined, undefined, this.correction?.tolerance_V) : undefined));
        const caseOf = (c: CheckCase | undefined, hover: string) => <span title={hover}
            className={`ownstudio-calibration-case${c?.ok === true ? ' ownstudio-pass' : c?.ok === false ? ' ownstudio-fail' : ''}`}
            data-ok={c?.ok === undefined ? '' : String(c.ok)}>{c?.value ?? '—'}</span>;
        const caseRow = (id: string, label: string, hover: string, check: WitnessCheck | undefined, hovers: [string, string]) =>
            <div className='ownstudio-calibration-case-row' key={id} data-cal-check={id} data-ok={check?.ok === undefined ? '' : String(check.ok)}
                data-cal-check-text={check ? `${check.name}: expected ${check.expected}, found ${check.found}` : ''}>
                <span className='ownstudio-calibration-case-key' title={hover}>{label}</span>
                {caseOf(check?.cases[0], hovers[0])}{caseOf(check?.cases[1], hovers[1])}
            </div>;
        const meter = row.kind === 'voltage' ? 'across' : 'in series with';
        return <>
            <div className='ownstudio-calibration-cases' data-cal-checks>
                <span /><span className='ownstudio-muted'>gain</span><span className='ownstudio-muted'>offset</span>
                {caseRow('readback', 'Before', 'Stored on the board', shown[0], ['Gain stored on the board', 'Offset stored on the board'])}
                {caseRow('restart', 'After', 'Used after a restart', shown[1], ['Gain used after a restart', 'Offset used after a restart'])}
                <span /><span className='ownstudio-muted'>meter</span><span className='ownstudio-muted'>board</span>
                {caseRow('witness', 'Measured', `At ${number(row.witness ?? 0)} V, a point not used for the fit`, shown[2],
                    ['Your meter', `The board, within ${tolerance} V of your meter`])}
            </div>
            {this.busy && <p className='ownstudio-muted'>Working with the board: keep the USB cable in…</p>}
            {this.problem && !this.busy && this.checks.length === 1 && this.checks[0].ok && <div className='ownstudio-calibration-actions'>
                <span title='The values are stored; the restart that checks them did not finish.'>The restart did not finish.</span>
                <button className='theia-button' data-cal-restart-again onClick={() => void this.retryRestart()}>Restart the board again</button>
            </div>}
            {pending && <div className='ownstudio-calibration-actions'>
                <span title={`${number(row.witness ?? 0)} V, not used for the fit: it needs the power on again.`}>Keep your meter {meter} {row.port}.</span>
                <button className='theia-button' data-cal-witness-run disabled={this.busy} onClick={() => void this.runWitness()}>Check {number(row.witness ?? 0)} V</button>
            </div>}
            {run && !run.done && this.renderAsk(row, run, 'Check')}
            {this.failed && <div className='ownstudio-calibration-actions'>
                <span className='ownstudio-refused' data-cal-failed title={this.failed}>The check failed: the old values are back.</span>
                <button className='theia-button' data-cal-again onClick={() => { this.step = 0; this.reset(); this.update(); }}>Back to the sensors</button></div>}
            {this.finished && <div className='ownstudio-calibration-actions'>
                <span className='ownstudio-pass-text' data-cal-finished title="The run's record keeps the points, the old and the new values.">{row.label} is calibrated.</span>
                <button className='theia-button secondary' data-cal-again onClick={() => { this.step = 0; this.reset(); this.update(); }}>Back to the sensors</button>
            </div>}
        </>;
    }

    /** Frames 35, 38, 39: the sensor as the board has it, in three short lines; the rest on hover. */
    protected renderInspector(row: CalibrationRow): React.ReactNode {
        const node = row.board;
        const c = this.correction;
        return <div className='ownstudio-calibration-inspector' data-cal-inspector>
            <div className='ownstudio-panel-head'>Inspector · {row.label}</div>
            {node ? <>
                <div>Now: <b data-cal-now>gain {number(node.rGain)} · offset {number(node.rOffset)}</b></div>
                {c && !c.refused && this.step >= 3 && !this.finished && !this.failed
                    && <div>New: <b data-cal-new>gain {number(c.gain)} · offset {number(c.offset)}</b></div>}
                <div className='ownstudio-muted' data-cal-origin
                    title={`${node.rStatus}.\nThe devicetree's: gain ${number(node.rDefaultGain)} · offset ${number(node.rDefaultOffset)}.`}>
                    {capital(originSentence(node))}{this.finished ? ', checked ✓' : '.'}</div>
            </> : <div className='ownstudio-muted' title={this.plan?.problem}>Not read from the board.</div>}
            <div className='ownstudio-muted' title='It follows the board to any setup.'>Stored on the board.</div>
        </div>;
    }
}

/** A message in short lines, one sentence each. */
function lines(text: string): React.ReactNode {
    return messageLines(text).map((line, i) => <div key={i}>{line}</div>);
}

function capital(text: string): string {
    return text.charAt(0).toUpperCase() + text.slice(1);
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
        registry.registerCommand(OPEN_CALIBRATION_COMMAND, { execute: (sensor?: string) => this.open(sensor) });
    }

    /** W18 (#122): a sensor's tile in the Inspector opens the tab with that sensor chosen. */
    async open(sensor?: string): Promise<void> {
        const widget = await this.widgets.getOrCreateWidget<CalibrationWidget>(CALIBRATION_WIDGET_ID);
        if (!widget.isAttached) {
            await this.shell.addWidget(widget, { area: 'main' });
        }
        await this.shell.activateWidget(widget.id);
        if (typeof sensor === 'string') {
            widget.pick(sensor);
        }
    }
}
