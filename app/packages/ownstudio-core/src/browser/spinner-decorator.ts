// SPDX-License-Identifier: LGPL-2.1-only
// W17 (#121): every turning arc Theia draws while it waits shows the OwnTech logo instead.
//
// Theia and its extensions mark a waiting icon with a few classes: the status bar's "$(name~spin)" (fa-spin),
// codicon-loading, codicon-modifier-spin, theia-animation-spin, Monaco's tree-item loading, Font Awesome's
// fa-spinner. Their glyph is a font character turned by CSS; the logo needs its eight rays, so this puts the
// logo's SVG inside each such element (style/spinner.css switches the glyph and the turn off), and takes it
// out again when the element stops waiting.
import { injectable } from '@theia/core/shared/inversify';
import { FrontendApplicationContribution } from '@theia/core/lib/browser';
import { ownTechSpinnerSvg, SPINNER_CLASS } from '../common/owntech-spinner.js';

export const SPINNER_HOST_CLASS = 'ownstudio-spinner-host';

/** The elements that turn while they wait. */
export const SPINNING_SELECTOR = [
    '.fa-spin', '.fa-pulse', '.fa-spinner',
    '.codicon-loading', '.codicon-modifier-spin', '.codicon-tree-item-loading',
    '.theia-animation-spin',
].join(',');

@injectable()
export class SpinnerDecorator implements FrontendApplicationContribution {

    protected observer: MutationObserver | undefined;
    protected scheduled = false;
    protected template: SVGElement | undefined;

    initialize(): void {
        this.observer = new MutationObserver(() => this.schedule());
        this.observer.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['class'] });
        this.decorate();
    }

    onStop(): void {
        this.observer?.disconnect();
    }

    protected schedule(): void {
        if (!this.scheduled) {
            this.scheduled = true;
            requestAnimationFrame(() => {
                this.scheduled = false;
                this.decorate();
            });
        }
    }

    protected decorate(): void {
        for (const host of Array.from(document.querySelectorAll<HTMLElement>(`:is(${SPINNING_SELECTOR}):not(.${SPINNER_HOST_CLASS})`))) {
            if (host.closest(`.${SPINNER_CLASS}`)) {
                continue;
            }
            host.classList.add(SPINNER_HOST_CLASS);
            // React may set the element's classes again: its logo is then still there.
            if (!host.querySelector(`:scope > .${SPINNER_CLASS}`)) {
                const logo = this.logo();
                host.appendChild(logo);
                // Every logo on the page keeps the same beat, also when a status bar item is drawn again.
                for (const animation of logo.getAnimations({ subtree: true })) {
                    animation.startTime = 0;
                }
            }
        }
        // An element that stopped waiting loses its logo (the start-up screen's is its own, not a host's).
        for (const logo of Array.from(document.querySelectorAll(`:not(.theia-preload) > .${SPINNER_CLASS}`))) {
            const host = logo.parentElement;
            if (host && !host.matches(SPINNING_SELECTOR)) {
                logo.remove();
                host.classList.remove(SPINNER_HOST_CLASS);
            }
        }
        for (const host of Array.from(document.querySelectorAll(`.${SPINNER_HOST_CLASS}:not(:is(${SPINNING_SELECTOR}))`))) {
            host.classList.remove(SPINNER_HOST_CLASS);
        }
    }

    protected logo(): SVGElement {
        if (!this.template) {
            const holder = document.createElement('div');
            holder.innerHTML = ownTechSpinnerSvg();
            this.template = holder.firstElementChild as SVGElement;
        }
        return this.template.cloneNode(true) as SVGElement;
    }
}
