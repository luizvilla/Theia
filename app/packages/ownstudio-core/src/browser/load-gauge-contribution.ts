// SPDX-License-Identifier: LGPL-2.1-only
import { inject, injectable } from '@theia/core/shared/inversify';
import { FrontendApplicationContribution, StatusBar, StatusBarAlignment } from '@theia/core/lib/browser';
import { BoardModel } from './board-model.js';
import { CodeReadingModel } from './code-reading-model.js';
import { Gauge, loadGauge } from '../common/load-gauge.js';
import { MarkdownStringImpl } from '@theia/core/lib/common/markdown-rendering/markdown-string.js';

/** T3 (frames T-1, T-2): the critical task's load in the status bar, worst case against the period the code states. */
@injectable()
export class LoadGaugeContribution implements FrontendApplicationContribution {
    @inject(BoardModel) protected readonly board: BoardModel;
    @inject(CodeReadingModel) protected readonly code: CodeReadingModel;
    @inject(StatusBar) protected readonly statusBar: StatusBar;

    onStart(): void {
        this.board.onDidChange(() => this.render());
        this.code.onDidChange(() => this.render());
        this.render();
    }

    onStop(): void {
        this.statusBar.removeElement('ownstudio.load');
    }

    /** The gauge as it is now, for the status bar and the inside view. */
    get gauge(): Gauge {
        return loadGauge(this.board.link?.load, this.code.reading?.setup?.period.value, !!this.board.link);
    }

    protected render(): void {
        const gauge = this.gauge;
        if (!this.board.link) {
            this.statusBar.removeElement('ownstudio.load');
            return;
        }
        this.statusBar.setElement('ownstudio.load', {
            text: `$(pulse) ${gauge.text}`,
            // one line per number (a plain string's line breaks are lost in the hover)
            tooltip: new MarkdownStringImpl(gauge.hover.split('\n').join('  \n')),
            className: `ownstudio-load ownstudio-load-${gauge.level}`,
            command: gauge.level === 'none' ? undefined : 'ownstudio.timing.check',     // T-2: what takes the time?
            alignment: StatusBarAlignment.RIGHT, priority: 997,
        });
    }
}
