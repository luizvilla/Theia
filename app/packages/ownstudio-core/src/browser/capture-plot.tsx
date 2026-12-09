// SPDX-License-Identifier: LGPL-2.1-only
// The capture plot, shared by the Lab's procedures and the serial link's captures (its own module, so the
// serial link does not import the procedure widget and close an import cycle back to the canvas).
import * as React from '@theia/core/shared/react';
import uPlot from 'uplot';
import 'uplot/dist/uPlot.min.css';
import { Waveform, eventWindow } from '../common/waveform.js';
import { PredictedStep, predictedAt } from '../common/design-sheet.js';
// Theia's esbuild pipeline selects uPlot's ESM entry even for this CommonJS
// TypeScript output, so the constructor is its default export at runtime.
const UPlot = ((uPlot as unknown as { default?: typeof uPlot }).default ?? uPlot) as typeof uPlot;

/** `triggerAt` (W13): the time of a scope's trigger, drawn as a dashed vertical line. */
interface PlotProps { waveform: Waveform; predicted?: PredictedStep; simulated?: Waveform; triggerAt?: number; }

const PREDICTED = { name: 'Predicted V_LOW1_V', stroke: '#b49cf0' };
const PLOT_COLOURS = ['#d99128', '#2c8dbf', '#2f9e60', '#9b6dcc'];

/** uPlot owns its canvas: React only gives it a mount and the accessible controls around it. */
export class InteractiveCapturePlot extends React.Component<PlotProps> {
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
        if (previous.waveform !== this.props.waveform || previous.predicted !== this.props.predicted || previous.simulated !== this.props.simulated
            || previous.triggerAt !== this.props.triggerAt) {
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
                draw: [plot => this.drawTrigger(plot)],
            },
        };
        this.plot = new UPlot(options, [this.props.waveform.t, ...series.map(channel => channel.values)] as uPlot.AlignedData, mount);
    }

    protected drawTrigger(plot: uPlot): void {
        const at = this.props.triggerAt;
        if (at === undefined) {
            return;
        }
        const x = plot.valToPos(at, 'x', true);
        if (x < plot.bbox.left || x > plot.bbox.left + plot.bbox.width) {
            return;
        }
        const ctx = plot.ctx;
        ctx.save();
        ctx.strokeStyle = '#e0a526';
        ctx.lineWidth = 1.5 * devicePixelRatio;
        ctx.setLineDash([5 * devicePixelRatio, 4 * devicePixelRatio]);
        ctx.beginPath();
        ctx.moveTo(x, plot.bbox.top);
        ctx.lineTo(x, plot.bbox.top + plot.bbox.height);
        ctx.stroke();
        ctx.restore();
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
        return <div className='ownstudio-capture-result' data-view-start={initial[0]} data-view-end={initial[1]} data-trigger-at={this.props.triggerAt}>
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
