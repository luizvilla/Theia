// SPDX-License-Identifier: LGPL-2.1-only
// W16 (#118, frames 58-59): the Safety gallery the Experiment checklist's Safety button opens. One button per
// measurement, its name only: green, or red when Core's latched fault names it; its limit and state on hover.
// Clear asks Core to clear the fault with the PWM off (Core-staging#190) and shows its four answers: cleared
// (green again, Run green), refused while the cause is there (amber, Try again), reboot only (red, no button).
import * as React from '@theia/core/shared/react';
import { inject, injectable, postConstruct } from '@theia/core/shared/inversify';
import { CommandContribution, CommandRegistry } from '@theia/core/lib/common';
import { ApplicationShell, HoverService, WidgetManager, codicon } from '@theia/core/lib/browser';
import { Message } from '@theia/core/shared/@lumino/messaging';
import { ReactWidget } from '@theia/core/lib/browser/widgets/react-widget';
import { BoardModel } from './board-model.js';
import { CanvasState } from './canvas-state.js';
import { messageNode } from './message-node.js';
import { PORT_OBJECTS, liveLabel, liveLimit } from '../common/live-bar.js';
import { ClearState, SAFETY_MEASUREMENTS, SafetyMeasurement, clearState, measurementHover, readFault } from '../common/safety-fault.js';

export const SAFETY_GALLERY_ID = 'ownstudio.safety.gallery';
export const OPEN_SAFETY_GALLERY_COMMAND = { id: 'ownstudio.safety.gallery.open', category: 'OwnStudio', label: 'Open Safety' };

const number = (value: number): string => value.toFixed(1).replace(/\.0$/, '');

@injectable()
export class SafetyGalleryWidget extends ReactWidget {
    @inject(BoardModel) protected readonly board: BoardModel;
    @inject(CanvasState) protected readonly canvas: CanvasState;
    @inject(HoverService) protected readonly hoverService: HoverService;

    /** Clear's last answer while the fault it was about is still the one latched; undefined before any Clear. */
    protected answer: { state: ClearState; said: string; fault: string } | undefined;
    protected clearing = false;

    @postConstruct()
    protected init(): void {
        this.id = SAFETY_GALLERY_ID;
        this.title.label = 'Safety';
        this.title.caption = "The board's safety: what tripped, and Clear";
        this.title.iconClass = codicon('shield');
        this.title.closable = true;
        this.addClass('ownstudio-workbench');
        this.addClass('ownstudio-safety-gallery');
        this.node.tabIndex = 0;
        this.board.onDidChange(() => this.update());
        this.canvas.onDidChange(() => this.update());
        this.update();
    }

    protected override onActivateRequest(msg: Message): void {
        super.onActivateRequest(msg);
        this.node.focus();
    }

    protected limit(name: SafetyMeasurement): string | undefined {
        const path = Object.values(PORT_OBJECTS).flat().find(p => liveLabel(p) === name);
        const limit = path && liveLimit(path, this.canvas.model, this.canvas.boardDefinition?.port_ratings);
        return limit ? `±${number(limit.value)} ${limit.unit}` : undefined;
    }

    protected async clear(): Promise<void> {
        const before = this.board.link?.safety?.fault ?? '';
        this.clearing = true;
        this.update();
        try {
            const answer = await this.board.clearSafety();
            this.answer = { state: clearState(answer), said: answer.result, fault: before };
        } catch (error) {
            this.answer = { state: 'refused', said: error instanceof Error ? error.message.replace(/^Error: /, '') : String(error), fault: before };
        } finally {
            this.clearing = false;
            this.update();
        }
    }

    protected hover(target: HTMLElement, text: string): void {
        this.hoverService.requestHover({ content: messageNode(target.ownerDocument, text), target, position: 'bottom' });
    }

    protected render(): React.ReactNode {
        const link = this.board.link;
        const safety = link?.safety;
        const fault = readFault(safety);
        // Clear's answer holds while the same fault is latched; a cleared fault turns everything green again
        const answer = this.answer && (fault ? this.answer.fault === safety!.fault && this.answer.state !== 'cleared' : this.answer.state === 'cleared')
            ? this.answer : undefined;
        const state: ClearState = this.clearing ? 'clearing' : fault ? (answer?.state ?? (fault.reboot ? 'reboot' : 'tripped')) : 'cleared';
        const said = answer?.said ?? fault?.words;
        const note = !link ? 'Connect the board to read its safety.'
            : safety === null ? "This firmware does not publish Core's Safety group: rebuild it with a newer Core to see a trip here."
                : undefined;
        return <div className='ownstudio-workbench-body ownstudio-safety-gallery-body' data-safety-state={fault ? state : 'ok'}>
            <h1 className='ownstudio-title'>Safety</h1>
            <div className='ownstudio-safety-grid'>
                {SAFETY_MEASUREMENTS.map(name => {
                    const tripped = !!fault?.measurements.includes(name);
                    const shown: ClearState | 'ok' = tripped ? state : answer?.state === 'cleared' ? 'cleared' : 'ok';
                    const hover = measurementHover(name, this.limit(name), shown, tripped ? said : undefined);
                    const colour = !tripped ? 'ok' : state === 'refused' ? 'refused' : state === 'clearing' ? 'clearing' : 'tripped';
                    return <div key={name} className={`ownstudio-safety-measure ownstudio-safety-${colour}`} role='button' tabIndex={0}
                        data-safety-measure={name} data-tripped={tripped} data-hover={hover}
                        onMouseEnter={e => this.hover(e.currentTarget, hover)}>{name}</div>;
                })}
            </div>
            {fault && !fault.measurements.length && <p className='ownstudio-safety-other' data-safety-other>{fault.words}</p>}
            {fault && state !== 'reboot' && <button className={`theia-button ownstudio-safety-clear ownstudio-safety-clear-${state}`} data-safety-clear={state}
                disabled={this.clearing} title={said} onClick={() => this.clear()}>
                {state === 'refused' ? 'Try again' : 'Clear'}</button>}
            {fault && state === 'reboot' && <p className='ownstudio-safety-reboot' data-safety-reboot title={said}>Unplug and replug the board.</p>}
            {note && <p className='ownstudio-muted' data-safety-note>{note}</p>}
        </div>;
    }
}

@injectable()
export class SafetyGalleryContribution implements CommandContribution {
    @inject(WidgetManager) protected readonly widgets: WidgetManager;
    @inject(ApplicationShell) protected readonly shell: ApplicationShell;

    registerCommands(registry: CommandRegistry): void {
        registry.registerCommand(OPEN_SAFETY_GALLERY_COMMAND, { execute: () => this.open() });
    }

    async open(): Promise<void> {
        const widget = await this.widgets.getOrCreateWidget<SafetyGalleryWidget>(SAFETY_GALLERY_ID);
        if (!widget.isAttached) {
            await this.shell.addWidget(widget, { area: 'main' });
        }
        await this.shell.activateWidget(widget.id);
    }
}
