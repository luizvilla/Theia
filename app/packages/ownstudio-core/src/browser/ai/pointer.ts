// SPDX-License-Identifier: LGPL-2.1-only
// K3 (#135, Q363, frame 73): the agent points at a part of the window: a yellow outline and a one-sentence bubble,
// gone at the next click. Names come from common/pointer.ts; a hidden part is shown first.
import { inject, injectable } from '@theia/core/shared/inversify';
import { CommandService } from '@theia/core/lib/common';
import { ApplicationShell } from '@theia/core/lib/browser';
import { PointerTarget, bubbleAt, findTarget, pointerTargets, unknownName } from '../../common/pointer.js';
import { LabChecklistModel } from '../lab-checklist-model.js';
import { SimulationChecklistModel } from '../simulation-checklist-model.js';
import { ProcedureModel } from '../procedure-model.js';
import { TIMELINE_WIDGET_ID } from '../timeline-widget.js';

const LAB_COMMAND = 'ownstudio.workbench.open.lab';

@injectable()
export class WindowPointer {
    @inject(ApplicationShell) protected readonly shell: ApplicationShell;
    @inject(CommandService) protected readonly commands: CommandService;
    @inject(LabChecklistModel) protected readonly checklist: LabChecklistModel;
    @inject(SimulationChecklistModel) protected readonly simulation: SimulationChecklistModel;
    @inject(ProcedureModel) protected readonly procedures: ProcedureModel;

    protected shown: { remove(): void } | undefined;

    /** Every name that can be pointed at now. */
    targets(): PointerTarget[] {
        const simulated = this.procedures.procedures.find(p => p.capture && p.targets?.includes('simulator'));
        const blocks = Array.from(document.querySelectorAll<HTMLElement>('#ownstudio\\.canvas .react-flow__node')).map(node => ({
            id: node.dataset.id ?? '', label: node.querySelector('.ownstudio-node-head')?.textContent?.trim() ?? '',
        })).filter(b => b.id && b.label);
        return pointerTargets({
            checks: this.checklist.checks(this.procedures.experimentProcedure).map(c => ({ id: c.id, label: c.label })),
            simulation: this.simulation.checks(simulated).map(c => ({ id: c.id, label: c.label })),
            blocks,
        });
    }

    /** Outlines the named part with the sentence beside it; a name that is not there answers with the names that are. */
    async point(name: string, sentence: string, second?: string): Promise<{ ok: boolean; text: string }> {
        const targets = this.targets();
        const target = findTarget(targets, name);
        if (!target) {
            return { ok: false, text: unknownName(targets, name) };
        }
        const element = await this.reveal(target);
        if (!element) {
            return { ok: false, text: `"${target.name}" is not on screen now.` };
        }
        this.draw(element, sentence, second);
        return { ok: true, text: `Pointed at ${target.name}. The outline goes at the person's next click.` };
    }

    clear(): void {
        this.shown?.remove();
        this.shown = undefined;
    }

    protected async reveal(target: PointerTarget): Promise<HTMLElement | undefined> {
        switch (target.kind) {
            case 'workbench':
                await this.commands.executeCommand(`ownstudio.workbench.open.${target.id}`);
                return this.find(`[id="${target.widgetId}"]`);
            case 'panel':
                await this.shell.revealWidget(target.widgetId);
                return this.find(`[id="${target.widgetId}"]`);
            case 'timeline':
                await this.shell.revealWidget(TIMELINE_WIDGET_ID);
                return this.find(`[id="${TIMELINE_WIDGET_ID}"]`);
            case 'run':
                await this.commands.executeCommand(LAB_COMMAND);
                return this.find(`[data-run-list="${target.list}"]`);
            case 'check':
                await this.commands.executeCommand(LAB_COMMAND);
                return this.find(`[data-lab-list="${target.list}"] [data-check="${target.id}"]`);
            case 'block':
                await this.shell.revealWidget('ownstudio.canvas');
                return this.find(`#ownstudio\\.canvas .react-flow__node[data-id="${CSS.escape(target.id)}"]`);
        }
    }

    /** The element once it is laid out (a panel just shown takes a frame or two). */
    protected async find(selector: string): Promise<HTMLElement | undefined> {
        for (let i = 0; i < 20; i++) {
            const element = document.querySelector<HTMLElement>(selector);
            const box = element?.getBoundingClientRect();
            if (element && box && box.width > 0 && box.height > 0) {
                element.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
                return element;
            }
            await new Promise(resolve => setTimeout(resolve, 50));
        }
        return undefined;
    }

    protected draw(element: HTMLElement, sentence: string, second?: string): void {
        this.clear();
        const box = element.getBoundingClientRect();
        const outline = document.createElement('div');
        outline.className = 'ownstudio-pointer';
        outline.dataset.pointer = 'outline';
        Object.assign(outline.style, { left: `${box.left - 3}px`, top: `${box.top - 3}px`, width: `${box.width + 6}px`, height: `${box.height + 6}px` });
        const bubble = document.createElement('div');
        bubble.className = 'ownstudio-pointer-bubble';
        bubble.dataset.pointer = 'bubble';
        bubble.textContent = sentence;
        if (second) {
            const small = document.createElement('small');
            small.textContent = second;
            bubble.appendChild(small);
        }
        document.body.append(outline, bubble);
        const at = bubbleAt({ left: box.left - 3, top: box.top - 3, width: box.width + 6, height: box.height + 6 },
            { width: bubble.offsetWidth, height: bubble.offsetHeight }, { width: window.innerWidth, height: window.innerHeight });
        Object.assign(bubble.style, { left: `${at.left}px`, top: `${at.top}px` });
        // Gone at the next click, or when the window changes size and the outline would miss.
        const gone = () => this.clear();
        const remove = () => {
            outline.remove();
            bubble.remove();
            document.removeEventListener('mousedown', gone, true);
            window.removeEventListener('resize', gone);
        };
        document.addEventListener('mousedown', gone, true);
        window.addEventListener('resize', gone);
        this.shown = { remove };
    }
}
