// SPDX-License-Identifier: LGPL-2.1-only
// #57 (Q241): Ctrl+Z and Ctrl+Y (and Edit › Undo, Redo) act on the surface that has the focus. Theia
// asks its handlers in order of priority and, when none has a say, undoes in the last active editor;
// this one answers for the canvas and the Design sheets, also when they have nothing to undo, so a
// Ctrl+Z there never changes a file.
import { inject, injectable, postConstruct } from '@theia/core/shared/inversify';
import { UndoRedoHandler } from '@theia/core/lib/browser/undo-redo-handler';
import { WidgetManager } from '@theia/core/lib/browser';
import { BOTTOM_SLOTS } from '../common/window-layout.js';
import type { CanvasWidget } from './canvas-widget.js';
import { WORKBENCHES, widgetId } from './workbenches.js';
import { RIGHT_SLOTS } from '../common/window-layout.js';
import type { DesignWidget } from './design-widget.js';
import type { InspectorWidget } from './window-widgets.js';

const DESIGN_WIDGET_ID = widgetId(WORKBENCHES.find(w => w.id === 'design')!);
const INSPECTOR_ID = RIGHT_SLOTS[1].widgetId;
/** Text being typed: undone as text by the input itself (Theia's handler for inputs), never as a canvas change. */
const TEXT_INPUT = 'input:not([type=range]):not([type=checkbox]), textarea';
type Surface = 'canvas' | 'design';
const MENUS = '.lm-MenuBar, .lm-Menu, #theia-top-panel';

@injectable()
export class SetupUndoHandler implements UndoRedoHandler<Surface> {
    // Looked up when asked: Theia builds its undo handlers before any widget.
    @inject(WidgetManager) protected readonly widgets: WidgetManager;

    /** Above the text editors' handlers, whose fallback is the last active editor. */
    readonly priority = 20000;
    /** Where the focus last was, outside the menus: the surface, not the element, which a redraw may remove. */
    protected lastSurface: Surface | undefined;

    @postConstruct()
    protected init(): void {
        document.addEventListener('focusin', event => {
            const target = event.target as Element;
            if (!target.closest?.(MENUS)) {
                this.lastSurface = this.surfaceOf(target);
            }
        }, true);
    }

    protected get canvas(): CanvasWidget | undefined {
        return this.widgets.tryGetWidget<CanvasWidget>(BOTTOM_SLOTS[0].widgetId);
    }

    protected surfaceOf(element: Element): Surface | undefined {
        // V4: the Inspector edits the canvas's values, so Ctrl+Z there undoes on the canvas.
        if (this.canvas?.node.contains(element) || this.widgets.tryGetWidget(INSPECTOR_ID)?.node.contains(element)) {
            return 'canvas';
        }
        return this.widgets.tryGetWidget<DesignWidget>(DESIGN_WIDGET_ID)?.node.contains(element) ? 'design' : undefined;
    }

    select(): Surface | undefined {
        const active = document.activeElement;
        // Choosing Edit › Undo takes the focus into the menu, and a redraw may drop the focused wire:
        // the surface is then the one that had the focus before.
        const surface = !active || active === document.body || active.closest(MENUS) ? this.lastSurface : this.surfaceOf(active);
        // A value being typed is undone as text, by the input itself.
        if (surface === 'design' && this.widgets.tryGetWidget<DesignWidget>(DESIGN_WIDGET_ID)?.typing) {
            return undefined;
        }
        if (surface === 'canvas' && active?.matches(TEXT_INPUT)) {
            // V6: an Inspector field whose value was taken (nothing typed since) undoes on the canvas, as frame 18 has it.
            const inspector = this.widgets.tryGetWidget<InspectorWidget>(INSPECTOR_ID);
            return inspector?.node.contains(active) && !inspector.typing ? surface : undefined;
        }
        return surface;
    }

    undo(surface: Surface): void {
        this.canvas?.step(surface, 'undo');
    }

    redo(surface: Surface): void {
        this.canvas?.step(surface, 'redo');
    }
}
