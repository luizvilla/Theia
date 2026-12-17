// SPDX-License-Identifier: LGPL-2.1-only
// T4 (frames T-4, T-5): the Timing tab, the live view of the newest Timing check: verdict first, one bar per state,
// a detailed view at 40 px per µs, the table. T6 (frame T-7) pairs the previous run above each bar.
import * as React from '@theia/core/shared/react';
import { inject, injectable, postConstruct } from '@theia/core/shared/inversify';
import { ReactWidget, codicon } from '@theia/core/lib/browser';
import { CommandService } from '@theia/core/lib/common';
import { ClipboardService } from '@theia/core/lib/browser/clipboard-service';
import { TimingRecord, TimingSegment } from '../common/timing-protocol.js';
import {
    DETAILED_PX_PER_US, OVERVIEW_PX_PER_US, TIMING_LEGEND, axisUs, barRects, sectionRows, stateMean, stateWorst, subline, tableMarkdown, tableRows,
    verdictPill
} from '../common/timing-view.js';
import { TimingModel } from './timing-model.js';
import { InspectorWidget } from './window-widgets.js';

export const TIMING_WIDGET_ID = 'ownstudio.timing';
export const TIMING_CHECK_COMMAND = { id: 'ownstudio.timing.check', category: 'OwnStudio', label: 'Timing check' };
export const TIMING_COMPARE_COMMAND = { id: 'ownstudio.timing.compare', category: 'OwnStudio', label: 'Compare with…' };
/** T7: a board left with the TIMING image gets the user's firmware back. */
export const TIMING_RESTORE_COMMAND = { id: 'ownstudio.timing.restore', category: 'OwnStudio', label: 'Put my firmware back' };

type View = 'overview' | 'detailed' | 'table';

@injectable()
export class TimingWidget extends ReactWidget {
    @inject(TimingModel) protected readonly model: TimingModel;
    @inject(InspectorWidget) protected readonly inspector: InspectorWidget;
    @inject(CommandService) protected readonly commands: CommandService;
    @inject(ClipboardService) protected readonly clipboard: ClipboardService;

    protected view: View = 'overview';
    protected selected: string | undefined;

    @postConstruct()
    protected init(): void {
        this.id = TIMING_WIDGET_ID;
        this.title.label = 'Timing';
        this.title.caption = 'Timing: the newest Timing check, one bar per state';
        this.title.iconClass = codicon('watch');
        this.title.closable = false;
        this.addClass('ownstudio-panel');
        this.addClass('ownstudio-timing');
        this.node.tabIndex = 0;
        this.model.onDidChange(() => this.update());
        this.update();
    }

    /** Selects a section (a click on its segment, or T5's CodeLens): its rows in the Inspector. */
    select(name: string | undefined): void {
        this.selected = name;
        const record = this.model.record;
        if (record && name) {
            this.inspector.select(name, sectionRows(record, name));
        }
        this.update();
    }

    setView(view: View): void {
        this.view = view;
        this.update();
    }

    protected render(): React.ReactNode {
        const record = this.model.record;
        if (!record) {
            return <div className='ownstudio-timing-empty' data-timing-empty>
                <span>No Timing check yet.</span>
                <button className='theia-button secondary' title='Builds a TIMING image, measures each state on the board, then puts your firmware back. No power is needed.'
                    onClick={() => this.commands.executeCommand(TIMING_CHECK_COMMAND.id)}>Run a Timing check</button>
            </div>;
        }
        const pill = verdictPill(record);
        const compared = this.model.compared;
        return <div className='ownstudio-timing-body' data-timing-view={this.view} data-timing-verdict={record.verdict} data-timing-record={record.path}
            data-timing-compared={compared?.path ?? ''}>
            <div className='ownstudio-timing-head'>
                <span className={`ownstudio-timing-pill ownstudio-timing-${pill.kind}`} data-timing-pill>{pill.text}</span>
                <b data-timing-headline>{record.headline}</b>
                <span className='ownstudio-timing-sub' data-timing-sub>{compared
                    ? `Compared with the run at ${compared.date.slice(11, 16)} (${compared.verdict === 'PASS' ? '✓' : '✕'}).` : subline(record)}</span>
                <span className='ownstudio-timing-spacer' />
                {(['overview', 'detailed', 'table'] as View[]).map(v => <button key={v} data-timing-show={v}
                    className={'theia-button secondary' + (this.view === v ? ' ownstudio-timing-on' : '')} onClick={() => this.setView(v)}>
                    {v[0].toUpperCase() + v.slice(1)}</button>)}
                <button className='theia-button secondary' data-timing-compare title='Pick an earlier Timing check to draw above each bar'
                    onClick={() => this.commands.executeCommand(TIMING_COMPARE_COMMAND.id)}>Compare with…</button>
                {this.view === 'table' && <button className='theia-button secondary' data-timing-copy
                    onClick={() => this.clipboard.writeText(tableMarkdown(record))}>Copy as Markdown</button>}
            </div>
            {this.view === 'table' ? this.renderTable(record) : <div className={this.view === 'detailed' ? 'ownstudio-timing-scroll' : ''}>
                {this.renderBars(record, this.view === 'detailed' ? DETAILED_PX_PER_US : OVERVIEW_PX_PER_US, compared)}</div>}
            {this.view !== 'table' && this.renderLegend(record)}
        </div>;
    }

    protected renderLegend(record: TimingRecord): React.ReactNode {
        const groups = new Set(Object.values(record.segments).flat().map(s => s.group));
        return <div className='ownstudio-timing-legend' data-timing-legend>
            {TIMING_LEGEND.filter(l => groups.has(l.group)).map(l => <span key={l.group}><i style={{ background: l.colour }} />{l.label}</span>)}
            <span><i className='ownstudio-timing-worst-key' />worst tick</span>
        </div>;
    }

    /** One bar per state on one time axis; budget and period dashed, the worst tick white; the compared run faded above. */
    protected renderBars(record: TimingRecord, pxus: number, compared?: TimingRecord): React.ReactNode {
        const detailed = pxus === DETAILED_PX_PER_US;
        const states = record.states.filter(s => record.segments[s]);
        const axis = axisUs(record, compared);
        const x0 = 70;
        const pair = !!compared;
        const bh = pair ? 13 : 20, gap = pair ? 36 : 30;
        const width = x0 + axis * pxus + 70, height = 24 + states.length * gap + 18;
        const step = detailed ? 5 : 10;
        const ticks = Array.from({ length: Math.floor(axis / step) + 1 }, (_, i) => i * step);
        const marks: Array<[number, string]> = [];
        if (record.budget_us) { marks.push([record.budget_us, `budget ${record.budget_us.toFixed(0)} µs`]); }
        if (record.period_us) { marks.push([record.period_us, `period ${record.period_us.toFixed(0)} µs`]); }
        const bar = (segments: TimingSegment[], worst: number | undefined, y: number, faded: boolean, state: string) => <g
            data-timing-bar={state} data-timing-faded={faded ? 'true' : undefined} data-timing-mean={stateMean(segments).toFixed(2)}>
            {barRects(segments, pxus, x0).map(r => {
                const label = detailed ? `${r.name} ${r.mean_us.toFixed(1)}` : r.mean_us.toFixed(1);
                const fits = r.width > (detailed ? label.length * 5.6 + 8 : 24) && bh >= 12;
                return <g key={r.name} data-timing-segment={r.name} data-timing-segment-mean={r.mean_us.toFixed(2)}
                    className={'ownstudio-timing-segment' + (this.selected === r.name && !faded ? ' selected' : '')}
                    onClick={faded ? undefined : () => this.select(r.name)}>
                    <rect x={r.x} y={y} width={Math.max(r.width - 2, 1)} height={bh} rx={r.group === 'rest' ? 3 : 2} fill={r.colour} opacity={faded ? 0.55 : 1}>
                        <title>{`${r.name}: ${r.mean_us.toFixed(1)} µs mean${r.worst_us !== null ? `, worst ${r.worst_us.toFixed(1)} µs` : ''}`}</title>
                    </rect>
                    {fits && !faded && <text x={r.x + 4} y={y + bh / 2 + 3.5} className='ownstudio-timing-seglabel'>{label}</text>}
                </g>;
            })}
            {worst !== undefined && <rect x={x0 + worst * pxus - 1.5} y={y - 3} width={3} height={bh + 6} fill='#fff' data-timing-worst={worst.toFixed(1)}>
                <title>{`worst tick ${worst.toFixed(1)} µs`}</title></rect>}
            {!faded && worst !== undefined && <text x={x0 + worst * pxus + 6} y={y + bh / 2 + 3.5}
                className={'ownstudio-timing-worstlabel' + (record.budget_us && worst > record.budget_us ? ' over' : '')}>
                {`${record.budget_us && worst > record.budget_us ? '▲ ' : ''}worst ${worst.toFixed(1)} · mean ${stateMean(segments).toFixed(1)}`}</text>}
        </g>;
        return <svg className='ownstudio-timing-bars' viewBox={`0 0 ${width} ${height}`}
            style={detailed ? { width, height } : { width: '100%', maxHeight: 220 }} data-timing-px={pxus}>
            {ticks.map(t => <g key={t}><line x1={x0 + t * pxus} y1={14} x2={x0 + t * pxus} y2={height - 14} className='ownstudio-timing-grid' />
                <text x={x0 + t * pxus} y={height - 3} textAnchor='middle' className='ownstudio-timing-tick'>{t}</text></g>)}
            {marks.map(([v, label]) => <g key={label} data-timing-mark={label}>
                <line x1={x0 + v * pxus} y1={10} x2={x0 + v * pxus} y2={height - 14} className='ownstudio-timing-mark' />
                <text x={x0 + v * pxus - 4} y={9} textAnchor='end' className='ownstudio-timing-marklabel'>{label}</text></g>)}
            {states.map((state, i) => {
                const y = 22 + i * gap;
                const before = compared?.segments[state];
                const now = record.segments[state];
                const delta = before ? stateMean(now) - stateMean(before) : undefined;
                return <g key={state} data-timing-state={state} data-timing-step={delta === undefined ? undefined : delta.toFixed(1)}>
                    <text x={x0 - 8} y={y + (pair ? 17 : 14)} textAnchor='end' className='ownstudio-timing-state'>{state}</text>
                    {before && bar(before, undefined, y, true, state)}
                    {before && <text x={x0 + stateMean(before) * pxus + 6} y={y + 10} className='ownstudio-timing-before'>{`before ${stateMean(before).toFixed(1)}`}</text>}
                    {bar(now, stateWorst(record, state), before ? y + bh + 3 : y, false, state)}
                    {delta !== undefined && <text x={width - 12} y={y + bh + 14} textAnchor='end'
                        className={'ownstudio-timing-delta ' + (delta < 0 ? 'better' : 'worse')} data-timing-delta={delta.toFixed(1)}>
                        {`${delta < 0 ? '−' : '+'}${Math.abs(delta).toFixed(1)} µs`}</text>}
                </g>;
            })}
        </svg>;
    }

    protected renderTable(record: TimingRecord): React.ReactNode {
        const { head, rows } = tableRows(record);
        return <table className='ownstudio-timing-table' data-timing-table>
            <thead><tr>{head.map(h => <th key={h}>{h}</th>)}</tr></thead>
            <tbody>{rows.map(r => <tr key={r.cells[0]} data-timing-row={r.cells[0]} onClick={() => this.select(r.cells[0])}>
                {r.cells.map((c, j) => <td key={j}>{j === 0 && r.colour && <i style={{ background: r.colour }} />}{c}</td>)}</tr>)}</tbody>
        </table>;
    }
}
