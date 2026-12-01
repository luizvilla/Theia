// SPDX-License-Identifier: LGPL-2.1-only
// The timeline strip under the bottom panel (SPEC §13, plan U18, frame 14):
// one event per dot of the line being worked on, the latest on the right. Since #67 each is an icon in a ring
// of the line's colour (branch lanes storyboard, A2): a solid yellow ring is where the setup is, a dashed one is
// where another branch leaves, and a burst of moves is one event with its count. Text is on hover.
// A click previews the dot; while an old dot is restored, "Back to latest" shows.
import * as React from '@theia/core/shared/react';
import { inject, injectable, postConstruct } from '@theia/core/shared/inversify';
import { ReactWidget } from '@theia/core/lib/browser/widgets/react-widget';
import { CommandService } from '@theia/core/lib/common';
import { TimelineModel } from './timeline-model.js';
import { EVENT_STYLE, ShownDot, shownDots, shownTitle } from '../common/timeline.js';

export const TIMELINE_WIDGET_ID = 'ownstudio.timeline';

/** Opens the dot preview in the centre. A command, so the strip (owned by the shell) does not depend on the shell. */
export const OPEN_TIMELINE_PREVIEW = 'ownstudio.timeline.openPreview';

@injectable()
export class TimelineWidget extends ReactWidget {
    @inject(TimelineModel) protected readonly model: TimelineModel;
    @inject(CommandService) protected readonly commands: CommandService;

    protected scroller: HTMLDivElement | null = null;
    protected lastCount = 0;

    @postConstruct()
    protected init(): void {
        this.id = TIMELINE_WIDGET_ID;
        this.addClass('ownstudio-timeline');
        this.model.onDidChange(() => this.update());
        this.update();
    }

    protected override onUpdateRequest(msg: Parameters<ReactWidget['onUpdateRequest']>[0]): void {
        super.onUpdateRequest(msg);
        // New dots arrive on the right: keep the latest in view.
        const count = this.model.strip?.dots.length ?? 0;
        if (count !== this.lastCount && this.scroller) {
            this.lastCount = count;
            requestAnimationFrame(() => this.scroller && (this.scroller.scrollLeft = this.scroller.scrollWidth));
        }
    }

    protected async pick(commit: string): Promise<void> {
        await this.model.select(commit);
        await this.commands.executeCommand(OPEN_TIMELINE_PREVIEW);
    }

    protected renderDot(shown: ShownDot, index: number, count: number): React.ReactNode {
        const strip = this.model.strip!;
        const style = EVENT_STYLE[shown.last.event] ?? EVENT_STYLE.code;
        const has = (commit: string | undefined) => !!commit && shown.dots.some(d => d.commit === commit);
        const head = has(strip.head);
        const classes = ['ownstudio-timeline-dot', `ownstudio-dot-${shown.last.event}`];
        if (head) { classes.push('ownstudio-timeline-head'); }
        if (has(this.model.selected)) { classes.push('ownstudio-timeline-selected'); }
        if (shown.forks.length) { classes.push('ownstudio-timeline-fork'); }
        const title = shownTitle(shown, strip.dots);
        return <button key={shown.last.commit} className={classes.join(' ')} data-commit={shown.last.commit} data-event={shown.last.event}
            data-count={shown.dots.length} data-forks={shown.forks.join(' ')} title={title} aria-label={title} onClick={() => this.pick(shown.last.commit)}>
            <svg viewBox='-15 -15 30 30' width='30' height='30' aria-hidden='true'>
                {index > 0 && <line className='ownstudio-timeline-link' x1='-15' y1='0' x2='-10' y2='0' />}
                {index < count - 1 && <line className='ownstudio-timeline-link' x1='10' y1='0' x2='15' y2='0' />}
                <circle className='ownstudio-timeline-ring' r='10' />
                {!!shown.forks.length && <circle className='ownstudio-timeline-fork-ring' r='13.2' />}
                <path className='ownstudio-timeline-icon' d={style.icon} stroke={style.colour} />
                {shown.dots.length > 1 && <text className='ownstudio-timeline-count' x='14.5' y='-8' textAnchor='end'>{shown.dots.length}</text>}
            </svg>
        </button>;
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
        return <div className='ownstudio-timeline-body' data-head={strip.head} data-detached={strip.detached} data-dots={strip.dots.length} data-shown={shown.length}>
            <div className='ownstudio-timeline-dots' ref={e => { this.scroller = e; }}>
                {shown.map((dot, i) => this.renderDot(dot, i, shown.length))}
                <span className='ownstudio-timeline-branch' title='The branch you are on'>{where}</span>
            </div>
            {strip.detached && strip.restored_from && <button className='theia-button secondary ownstudio-timeline-back' data-action='back'
                disabled={this.model.busy} onClick={() => this.model.back()}>Back to latest</button>}
        </div>;
    }
}
