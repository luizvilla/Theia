// SPDX-License-Identifier: LGPL-2.1-only
// V12 (frame 25, Q271): the bench's wiring diagram in the centre: TWIST's own draw.io drawing, chosen by how the
// canvas wires the board, its labels (supply, limit, load) filled from the canvas and following it; exported as SVG
// and PDF with draw.io's viewer, with no network; Edit in draw.io when it is installed. A canvas without a template
// says so.
import * as React from '@theia/core/shared/react';
import { inject, injectable, postConstruct } from '@theia/core/shared/inversify';
import { ApplicationShell, codicon, WidgetManager } from '@theia/core/lib/browser';
import { ReactWidget } from '@theia/core/lib/browser/widgets/react-widget';
import { CommandContribution, CommandRegistry, MessageService } from '@theia/core/lib/common';
import { WorkspaceService } from '@theia/workspace/lib/browser/workspace-service';
import { SetupService, WiringShown } from '../common/setup-protocol.js';
import { CanvasState } from './canvas-state.js';

export const WIRING_WIDGET_ID = 'ownstudio.wiring';
export const WIRING_OPEN_COMMAND = { id: 'ownstudio.setup.wiringDiagram', label: 'Wiring diagram', category: 'Setup' };
export const WIRING_EXPORT_SVG_COMMAND = { id: 'ownstudio.wiring.exportSvg', label: 'Export wiring diagram as SVG', category: 'Setup' };
export const WIRING_EXPORT_PDF_COMMAND = { id: 'ownstudio.wiring.exportPdf', label: 'Export wiring diagram as PDF', category: 'Setup' };
export const WIRING_EDIT_COMMAND = { id: 'ownstudio.wiring.edit', label: 'Edit wiring diagram in draw.io', category: 'Setup' };
/** A canvas edit is drawn again once the edits stop for this long. */
const FOLLOW_MS = 250;

@injectable()
export class WiringWidget extends ReactWidget {
    @inject(CanvasState) protected readonly canvas: CanvasState;
    @inject(SetupService) protected readonly setups: SetupService;
    @inject(WorkspaceService) protected readonly workspace: WorkspaceService;
    @inject(MessageService) protected readonly messages: MessageService;

    protected shown: WiringShown | undefined;
    protected problem: string | undefined;
    protected busy: string | undefined;
    protected exported: string | undefined;
    protected timer: ReturnType<typeof setTimeout> | undefined;
    /** The canvas a drawing was asked for: an older answer arriving late is dropped. */
    protected asked = '';

    @postConstruct()
    protected init(): void {
        this.id = WIRING_WIDGET_ID;
        this.title.label = 'Wiring diagram';
        this.title.caption = 'Wiring diagram: TWIST\'s drawing, labels from the canvas';
        this.title.iconClass = codicon('plug');
        this.title.closable = true;
        this.addClass('ownstudio-wiring');
        this.node.tabIndex = 0;
        this.toDispose.push(this.canvas.onDidChange(() => this.follow()));
        this.toDispose.push({ dispose: () => clearTimeout(this.timer) });
        void this.draw();
    }

    protected override onActivateRequest(): void {
        this.node.focus();
    }

    protected follow(): void {
        clearTimeout(this.timer);
        this.timer = setTimeout(() => { void this.draw(); }, FOLLOW_MS);
    }

    protected async draw(): Promise<void> {
        const canvas = JSON.stringify(this.canvas.model);
        if (canvas === this.asked && this.shown) {
            return;
        }
        this.asked = canvas;
        try {
            const shown = await this.setups.wiringDiagram(this.canvas.model);
            if (canvas !== this.asked) {
                return;
            }
            this.shown = shown;
            this.problem = undefined;
        } catch (error) {
            this.problem = `The wiring diagram cannot be drawn: ${error instanceof Error ? error.message : error}`;
        }
        this.update();
    }

    protected async folder(): Promise<string | undefined> {
        return (await this.workspace.roots)[0]?.resource.path.fsPath();
    }

    async exportAs(format: 'svg' | 'pdf'): Promise<void> {
        const folder = await this.folder();
        if (!folder) {
            this.messages.warn('Open an OwnStudio setup before exporting its wiring diagram.');
            return;
        }
        this.busy = format;
        this.update();
        try {
            this.exported = await this.setups.exportWiring(folder, this.canvas.model, format);
            this.messages.info(`Wiring diagram written to ${this.exported.slice(folder.length + 1)}.`);
        } catch (error) {
            this.messages.error(`The wiring diagram could not be exported: ${error instanceof Error ? error.message : error}`);
        } finally {
            this.busy = undefined;
            this.update();
        }
    }

    async edit(): Promise<void> {
        const folder = await this.folder();
        if (!folder) {
            return;
        }
        try {
            const file = await this.setups.editWiring(folder, this.canvas.model);
            this.messages.info(`Opened ${file.slice(folder.length + 1)} in draw.io. OwnStudio fills its labels again from the canvas each time.`);
        } catch (error) {
            this.messages.error(error instanceof Error ? error.message : String(error));
        }
    }

    protected render(): React.ReactNode {
        const shown = this.shown;
        const drawio = !!shown?.drawio;
        return <div className='ownstudio-wiring-body'>
            <div className='ownstudio-wiring-centre'>
                <div className='ownstudio-panel-head'>Wiring diagram</div>
                {this.problem && <p className='ownstudio-problem' data-wiring-problem>{this.problem}</p>}
                {!shown && !this.problem && <p className='ownstudio-muted'>Drawing…</p>}
                {shown && !shown.ok && <p className='ownstudio-wiring-none' data-wiring-reason>{shown.reason}</p>}
                {shown?.ok && <div className='ownstudio-wiring-card'>
                    <img data-wiring-diagram={shown.template} alt={`Wiring diagram: ${shown.title}`}
                        src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(shown.svg)}`} />
                </div>}
            </div>
            <div className='ownstudio-wiring-side'>
                <div className='ownstudio-panel-head'>Wiring diagram</div>
                <div className='ownstudio-field'><span>Template</span><span data-wiring-template>{shown?.ok ? shown.title : 'none'}</span></div>
                <div className='ownstudio-field'><span>From</span><span>{shown?.ok ? shown.from : 'TWIST, draw.io'}</span></div>
                <div className='ownstudio-wiring-actions'>
                    {(['svg', 'pdf'] as const).map(format => <button key={format} className='theia-button secondary' data-wiring-export={format}
                        disabled={!shown?.ok || !!this.busy} onClick={() => this.exportAs(format)}>
                        {this.busy === format ? 'Exporting…' : `Export ${format.toUpperCase()}`}</button>)}
                    <button className='theia-button secondary' data-wiring-edit disabled={!shown?.ok || !drawio}
                        title={drawio ? 'Opens the filled drawing in draw.io' : 'draw.io is not installed: get it from drawio.com'}
                        onClick={() => this.edit()}>Edit in draw.io</button>
                </div>
                {shown?.ok && !drawio && <p className='ownstudio-muted' data-wiring-no-drawio>draw.io is not installed: Edit opens the drawing there once it is.</p>}
                <p className='ownstudio-muted'>Labels follow the canvas: supply, limit, load.</p>
                {this.exported && <p className='ownstudio-muted' data-wiring-exported={this.exported}>Last export: {this.exported.split('/').slice(-3).join('/')}</p>}
            </div>
        </div>;
    }
}

@injectable()
export class WiringContribution implements CommandContribution {
    @inject(WidgetManager) protected readonly widgets: WidgetManager;
    @inject(ApplicationShell) protected readonly shell: ApplicationShell;

    protected async widget(): Promise<WiringWidget> {
        const widget = await this.widgets.getOrCreateWidget<WiringWidget>(WIRING_WIDGET_ID);
        if (!widget.isAttached) {
            await this.shell.addWidget(widget, { area: 'main' });
        }
        await this.shell.activateWidget(widget.id);
        return widget;
    }

    registerCommands(registry: CommandRegistry): void {
        registry.registerCommand(WIRING_OPEN_COMMAND, { execute: () => this.widget() });
        registry.registerCommand(WIRING_EXPORT_SVG_COMMAND, { execute: async () => (await this.widget()).exportAs('svg') });
        registry.registerCommand(WIRING_EXPORT_PDF_COMMAND, { execute: async () => (await this.widget()).exportAs('pdf') });
        registry.registerCommand(WIRING_EDIT_COMMAND, { execute: async () => (await this.widget()).edit() });
    }
}
