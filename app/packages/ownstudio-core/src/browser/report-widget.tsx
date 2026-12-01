// SPDX-License-Identifier: LGPL-2.1-only
// #60: a report opens as a page in the centre, not as HTML source, with "Open in browser".
import * as React from '@theia/core/shared/react';
import { inject, injectable, postConstruct } from '@theia/core/shared/inversify';
import { ApplicationShell, OpenHandler, WidgetManager, codicon } from '@theia/core/lib/browser';
import { ReactWidget } from '@theia/core/lib/browser/widgets/react-widget';
import { WindowService } from '@theia/core/lib/browser/window/window-service';
import { FileService } from '@theia/filesystem/lib/browser/file-service';
import URI from '@theia/core/lib/common/uri';
import { isReport, shownReport } from '../common/report.js';

export const REPORT_WIDGET_ID = 'ownstudio.report';
export interface ReportOptions { uri: string }

@injectable()
export class ReportWidget extends ReactWidget {
    @inject(FileService) protected readonly files: FileService;
    @inject(WindowService) protected readonly windows: WindowService;

    protected uri: URI | undefined;
    protected html: string | undefined;
    protected problem: string | undefined;

    @postConstruct()
    protected init(): void {
        this.title.iconClass = codicon('report');
        this.title.closable = true;
        this.addClass('ownstudio-report');
        this.node.tabIndex = 0;
    }

    async setReport(uri: URI): Promise<void> {
        this.uri = uri;
        this.id = `${REPORT_WIDGET_ID}:${uri}`;
        this.title.label = uri.path.name;
        this.title.caption = uri.path.fsPath();
        try {
            this.html = shownReport((await this.files.read(uri)).value);
        } catch (error) {
            this.problem = `The report cannot be read: ${error instanceof Error ? error.message : error}`;
        }
        this.update();
    }

    protected override onActivateRequest(): void {
        this.node.focus();
    }

    protected render(): React.ReactNode {
        return <>
            <div className='ownstudio-report-bar'>
                <button className='theia-button secondary' data-action='open-in-browser'
                    onClick={() => this.uri && this.windows.openNewWindow(this.uri.toString(), { external: true })}>
                    <span className={codicon('link-external')} /> Open in browser</button>
            </div>
            {this.problem && <p className='ownstudio-problem'>{this.problem}</p>}
            {/* No scripts and no access to the app: a report is a page to read. */}
            {this.html !== undefined && <iframe sandbox='' srcDoc={this.html} title={this.title.label} />}
        </>;
    }
}

@injectable()
export class ReportOpenHandler implements OpenHandler {
    readonly id = 'ownstudio.report.open';
    readonly label = 'Report';
    @inject(WidgetManager) protected readonly widgets: WidgetManager;
    @inject(ApplicationShell) protected readonly shell: ApplicationShell;

    canHandle(uri: URI): number {
        return uri.scheme === 'file' && isReport(uri.path.toString()) ? 2000 : 0;
    }

    async open(uri: URI): Promise<ReportWidget> {
        const widget = await this.widgets.getOrCreateWidget<ReportWidget>(REPORT_WIDGET_ID, { uri: uri.toString() } as ReportOptions);
        if (!widget.isAttached) {
            await this.shell.addWidget(widget, { area: 'main' });
        }
        await this.shell.activateWidget(widget.id);
        return widget;
    }
}
