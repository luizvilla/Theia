// SPDX-License-Identifier: LGPL-2.1-only
// The timeline strip under the bottom panel (SPEC §13, plan U18, frame 14):
// one event per dot of the line being worked on, the latest on the right. Since #67 each is an icon in a ring
// of the line's colour (branch lanes storyboard, A2): a solid yellow ring is where the setup is, a dashed one is
// where another branch leaves, and a burst of moves is one event with its count. Text is on hover.
// A click previews the dot; while an old dot is restored, "Back to latest" shows.
// V13 (Q276, Q281): where the history forks, each branch that leaves is a lane under the line, from the event it
// leaves at; three lanes at most, the others behind "n more lanes"; right-click a lane to switch to it, rename or
// hide it (nothing is deleted). A lane's dot previews and restores like the line's.
import * as React from '@theia/core/shared/react';
import { inject, injectable, postConstruct } from '@theia/core/shared/inversify';
import { ReactWidget } from '@theia/core/lib/browser/widgets/react-widget';
import { CommandService } from '@theia/core/lib/common';
import { SingleTextInputDialog } from '@theia/core/lib/browser/dialogs';
import { MessageLoop } from '@theia/core/shared/@lumino/messaging';
import { Widget } from '@theia/core/shared/@lumino/widgets';
import { TimelineModel } from './timeline-model.js';
import { TimelineDot } from '../common/setup-protocol.js';
import { avatarColour } from '../common/gallery.js';
import { initial } from '../common/setup-settings.js';
import { LaneRow, STRIP_HEIGHTS, ShownDot, dotStyle, laneRows, shownDots, shownTitle } from '../common/timeline.js';

/** One event's width on the strip. */
const DOT_W = 30;

export const TIMELINE_WIDGET_ID = 'ownstudio.timeline';

/** A branch's name as setups.py makes it from what is typed (slug()). */
export const branchSlug = (text: string): string => text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'setup';

/** Opens the dot preview in the centre. A command, so the strip (owned by the shell) does not depend on the shell. */
export const OPEN_TIMELINE_PREVIEW = 'ownstudio.timeline.openPreview';

@injectable()
export class TimelineWidget extends ReactWidget {
    @inject(TimelineModel) protected readonly model: TimelineModel;
    @inject(CommandService) protected readonly commands: CommandService;

    protected scroller: HTMLDivElement | null = null;
    protected lastCount = 0;
    /** V13: the lane whose menu is open, and where; whether "more lanes" is open. */
    protected menu: { lane: string; x: number; y: number } | undefined;
    protected moreOpen: { x: number; y: number } | undefined;
    protected height = STRIP_HEIGHTS[0];
    protected readonly closeMenus = (e: MouseEvent) => {
        if ((this.menu || this.moreOpen) && !(e.target as HTMLElement).closest?.('.ownstudio-lane-menu, [data-lanes-more]')) {
            this.menu = undefined;
            this.moreOpen = undefined;
            this.update();
        }
    };

    @postConstruct()
    protected init(): void {
        this.id = TIMELINE_WIDGET_ID;
        this.addClass('ownstudio-timeline');
        this.model.onDidChange(() => this.update());
        document.addEventListener('mousedown', this.closeMenus, true);
        this.toDispose.push({ dispose: () => document.removeEventListener('mousedown', this.closeMenus, true) });
        this.update();
    }

    /**
     * The latest events stay in sight: whenever the rows grow (the strip read at start, a new dot, a lane), the strip
     * scrolls to its end. Watching the rows' size catches the first drawing too, which a scroll after an update missed.
     */
    protected attachScroller(element: HTMLDivElement | null): void {
        if (!element || element === this.scroller) {
            return;
        }
        this.scroller = element;
        const rows = element.firstElementChild;
        if (rows && typeof ResizeObserver !== 'undefined') {
            const observer = new ResizeObserver(() => { element.scrollLeft = element.scrollWidth; });
            observer.observe(rows);
            this.toDispose.push({ dispose: () => observer.disconnect() });
        }
    }

    /** The strip grows with its lanes: 44, 72, 100 px. */
    protected setHeight(height: number): void {
        if (height === this.height) {
            return;
        }
        this.height = height;
        this.node.style.minHeight = this.node.style.maxHeight = `${height}px`;
        document.body.style.setProperty('--ownstudio-strip-height', `${height}px`);
        if (this.parent) {
            MessageLoop.sendMessage(this.parent, Widget.Msg.FitRequest);
        }
    }

    protected async rename(lane: string): Promise<void> {
        // V14 (off-path): the names on the strip are refused here, as git would (the setup's other branches by the backend).
        const taken = new Set([this.model.strip?.branch, ...(this.model.strip?.lanes ?? []).map(l => l.name)].filter(n => n && n !== lane));
        const name = await new SingleTextInputDialog({ title: 'Rename branch', initialValue: lane, confirmButtonLabel: 'Rename',
            validate: text => !text.trim() ? 'A branch needs a name.'
                : taken.has(branchSlug(text)) ? `A branch named ${branchSlug(text)} exists already.` : '' }).open();
        if (name !== undefined && branchSlug(name) !== lane) {
            await this.model.renameLane(lane, name);
        }
    }

    protected async act(action: 'switch' | 'rename' | 'hide', lane: string): Promise<void> {
        this.menu = undefined;
        this.update();
        if (action === 'switch') {
            await this.model.switchLane(lane);
        } else if (action === 'rename') {
            await this.rename(lane);
        } else {
            await this.model.hideLane(lane, true);
        }
    }

    protected override onUpdateRequest(msg: Parameters<ReactWidget['onUpdateRequest']>[0]): void {
        super.onUpdateRequest(msg);
        // New dots arrive on the right: keep the latest in view.
        // V13: a lane adds width at the end too; React draws after this returns, so the scroll waits for it.
        const count = (this.model.strip?.dots.length ?? 0) + (this.model.strip?.lanes ?? []).reduce((n, l) => n + l.dots.length, 0);
        if (count !== this.lastCount) {
            this.lastCount = count;
            setTimeout(() => this.scroller && (this.scroller.scrollLeft = this.scroller.scrollWidth), 50);
        }
    }

    protected async pick(commit: string): Promise<void> {
        await this.model.select(commit);
        await this.commands.executeCommand(OPEN_TIMELINE_PREVIEW);
    }

    protected renderDot(shown: ShownDot, index: number, count: number, line?: TimelineDot[]): React.ReactNode {
        const strip = this.model.strip!;
        const style = dotStyle(shown.last);
        const has = (commit: string | undefined) => !!commit && shown.dots.some(d => d.commit === commit);
        const head = has(strip.head);
        const classes = ['ownstudio-timeline-dot', `ownstudio-dot-${shown.last.event}`];
        if (head) { classes.push('ownstudio-timeline-head'); }
        if (has(this.model.selected)) { classes.push('ownstudio-timeline-selected'); }
        if (shown.forks.length) { classes.push('ownstudio-timeline-fork'); }
        const ai = shown.last.ai ?? undefined;      // K5 (Q360): a step of the AI takeover carries the AI mark
        if (ai) { classes.push('ownstudio-timeline-ai'); }
        const by = shown.last.by ?? undefined;     // Q341: a dot someone else made carries their initial
        const title = shownTitle(shown, line ?? strip.dots) + (by ? `\nby ${by}` : '');
        return <button key={shown.last.commit} className={classes.join(' ')} data-commit={shown.last.commit} data-event={shown.last.event}
            data-verdict={shown.last.verdict ?? undefined} data-count={shown.dots.length} data-forks={shown.forks.join(' ')} data-ai={ai ?? ''}
            title={title} aria-label={title} onClick={() => this.pick(shown.last.commit)}>
            <svg viewBox='-15 -15 30 30' width='30' height='30' aria-hidden='true'>
                {index > 0 && <line className='ownstudio-timeline-link' x1='-15' y1='0' x2='-10' y2='0' />}
                {index < count - 1 && <line className='ownstudio-timeline-link' x1='10' y1='0' x2='15' y2='0' />}
                <circle className='ownstudio-timeline-ring' r='10' />
                {!!shown.forks.length && <circle className='ownstudio-timeline-fork-ring' r='13.2' />}
                <path className='ownstudio-timeline-icon' d={style.icon} stroke={style.colour} />
                {shown.dots.length > 1 && <text className='ownstudio-timeline-count' x='14.5' y='-8' textAnchor='end'>{shown.dots.length}</text>}
                {ai && <g className='ownstudio-timeline-ai-mark'>
                    <circle cx='9.5' cy='-8.5' r='5.5' />
                    <text x='9.5' y='-6' textAnchor='middle'>AI</text>
                </g>}
                {by && <g className='ownstudio-timeline-by' data-by={by}>
                    <circle cx='-9.5' cy='8.5' r='5.5' fill={avatarColour(by)} />
                    <text x='-9.5' y='11' textAnchor='middle'>{initial(by)}</text>
                </g>}
            </svg>
        </button>;
    }

    /** A lane: an elbow down from the event it leaves at, then its own events, then its name. Right-click: its menu. */
    protected renderLane(row: LaneRow, index: number, line: TimelineDot[]): React.ReactNode {
        const fork = line.findIndex(d => d.commit === row.from);
        const before = line.slice(0, fork + 1);
        const lane = this.model.strip?.lanes?.find(l => l.name === row.name);
        const name = lane?.by ? (lane.ghost ? `${lane.by}, before` : `${lane.by} · ${row.name.replace(/^by-[^/]+\//, '')}`) : row.name;
        return <div key={row.name} className={'ownstudio-timeline-row ownstudio-timeline-lane' + (lane?.ghost ? ' ownstudio-timeline-ghost' : '')}
            data-lane={row.name} data-from={row.from} data-by={lane?.by ?? ''} data-ghost={!!lane?.ghost}
            title={`${row.name}: right-click to switch to it, rename or hide it`}
            onContextMenu={e => { e.preventDefault(); this.moreOpen = undefined; this.menu = { lane: row.name, x: e.clientX, y: e.clientY }; this.update(); }}>
            <span className='ownstudio-timeline-indent' style={{ width: Math.max(0, row.column) * DOT_W }} />
            <svg className='ownstudio-timeline-elbow' viewBox={`0 0 ${DOT_W} 28`} width={DOT_W} height='28' aria-hidden='true'>
                <path d={`M15 ${-5 - 28 * index}V14H${DOT_W}`} />
            </svg>
            {row.shown.map((dot, i) => this.renderDot(dot, i + 1, row.shown.length + 1, [...before, ...row.shown.flatMap(s => s.dots)]))}
            <span className='ownstudio-timeline-branch ownstudio-timeline-lane-name'>{name}</span>
        </div>;
    }

    protected render(): React.ReactNode {
        const strip = this.model.strip;
        if (!strip) {
            return <div className='ownstudio-timeline-body'>
                                <span className='ownstudio-muted'>Timeline</span>
            </div>;
        }
        const where = strip.branch ?? `${strip.restored_from ?? 'detached'} · restored`;
        const shown = shownDots(strip.dots, strip.forks, strip.head);
        const { rows, more } = laneRows(shown, strip.lanes ?? [], this.model.promoted, strip.head);
        this.setHeight(STRIP_HEIGHTS[rows.length]);
        const menu = this.menu;
        return <div className='ownstudio-timeline-body' data-head={strip.head} data-detached={strip.detached} data-dots={strip.dots.length} data-shown={shown.length}
            data-lanes={rows.length + 1} style={{ height: this.height }}>
            <div className='ownstudio-timeline-dots' ref={e => this.attachScroller(e)}>
                <div className='ownstudio-timeline-rows'>
                    <div className='ownstudio-timeline-row ownstudio-timeline-line-row' data-lane={strip.branch ?? ''} data-current>
                        {shown.map((dot, i) => this.renderDot(dot, i, shown.length))}
                        <span className='ownstudio-timeline-branch' title='The branch you are on'>{where}{rows.length ? ' · current' : ''}</span>
                    </div>
                    {rows.map((row, i) => this.renderLane(row, i, strip.dots))}
                </div>
            </div>
            {!!more.length && <button className='theia-button secondary ownstudio-timeline-more' data-lanes-more={more.length}
                onClick={e => { this.menu = undefined; this.moreOpen = this.moreOpen ? undefined : { x: e.clientX, y: e.clientY }; this.update(); }}>
                {more.length} more {more.length === 1 ? 'lane' : 'lanes'} ▾</button>}
            {this.moreOpen && <div className='ownstudio-lane-menu ownstudio-lane-more'
                style={{ right: window.innerWidth - this.moreOpen.x - 40, bottom: window.innerHeight - this.moreOpen.y + 14 }}>
                {more.map(lane => <button key={lane.name} data-more-lane={lane.name}
                    onClick={() => { this.moreOpen = undefined; void this.model.hideLane(lane.name, false); }}>
                    {lane.name}{lane.hidden ? <small> hidden</small> : ''}</button>)}
            </div>}
            {menu && <div className='ownstudio-lane-menu' data-lane-menu={menu.lane} style={{ left: menu.x, bottom: window.innerHeight - menu.y + 4 }}>
                <div className='ownstudio-lane-menu-title'>{menu.lane}</div>
                <button data-lane-action='switch' onClick={() => this.act('switch', menu.lane)}>Switch to this branch</button>
                <button data-lane-action='rename' onClick={() => this.act('rename', menu.lane)}>Rename…</button>
                <button data-lane-action='hide' onClick={() => this.act('hide', menu.lane)}>Hide this lane</button>
                <small>nothing is deleted</small>
            </div>}
            {strip.detached && strip.restored_from && <button className='theia-button secondary ownstudio-timeline-back' data-action='back'
                disabled={this.model.busy} onClick={() => this.model.back()}>Back to latest</button>}
        </div>;
    }
}
