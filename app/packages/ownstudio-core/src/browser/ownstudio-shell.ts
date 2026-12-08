// SPDX-License-Identifier: LGPL-2.1-only
import { inject, injectable } from '@theia/core/shared/inversify';
import { ApplicationShell, Layout, Widget } from '@theia/core/lib/browser';
import { BoxPanel } from '@theia/core/shared/@lumino/widgets';
import { TheiaSplitPanel } from '@theia/core/lib/browser/shell/theia-split-panel';
import { TIMELINE_WIDGET_ID, TimelineWidget } from './timeline-widget.js';

/**
 * Theia's shell with the live bar (W2) above the centre, the timeline strip (SPEC §13) under the centre and the
 * bottom panel, between the two side bars, as storyboard frame 0 draws it.
 * Only the column between the side bars changes: the bottom panel keeps its
 * split parent, so Theia's resizing and layout restore work as before.
 */
@injectable()
export class OwnStudioApplicationShell extends ApplicationShell {

    @inject(TimelineWidget) protected readonly timeline: TimelineWidget;
    /**
     * W2: the live bar's place above the centre. The bar itself comes at start-up (LiveBarContribution):
     * it reads the canvas, whose widget needs this shell, so the shell cannot take it when it is built.
     */
    readonly liveBarSlot = new BoxPanel({ direction: 'top-to-bottom', spacing: 0 });

    protected override createLayout(): Layout {
        const bottomSplitLayout = this.createSplitLayout([this.mainPanel, this.bottomPanel], [1, 0], { orientation: 'vertical', spacing: 0 });
        const panelForBottomArea = new TheiaSplitPanel({ layout: bottomSplitLayout });
        panelForBottomArea.id = 'theia-bottom-split-panel';
        const centreColumn = new BoxPanel({ layout: this.createBoxLayout([this.liveBarWidget(), panelForBottomArea, this.timelineWidget()], [0, 1, 0], { direction: 'top-to-bottom', spacing: 0 }) });
        centreColumn.id = 'ownstudio-centre-column';
        const leftRightSplitLayout = this.createSplitLayout([this.leftPanelHandler.container, centreColumn, this.rightPanelHandler.container], [0, 1, 0], { orientation: 'horizontal', spacing: 0 });
        const panelForSideAreas = new TheiaSplitPanel({ layout: leftRightSplitLayout });
        panelForSideAreas.id = 'theia-left-right-split-panel';
        return this.createBoxLayout([this.topPanel, panelForSideAreas, this.statusBar], [0, 1, 0], { direction: 'top-to-bottom', spacing: 0 });
    }

    /** createLayout() runs from the shell's @postConstruct, after property injection. */
    protected timelineWidget(): Widget {
        return this.timeline;
    }

    /** W2 (frames 32-34): the live bar over the centre, whichever procedure is open. */
    protected liveBarWidget(): Widget {
        this.liveBarSlot.id = 'ownstudio-live-bar-slot';
        return this.liveBarSlot;
    }
}

export { TIMELINE_WIDGET_ID };
