// SPDX-License-Identifier: LGPL-2.1-only
import { ConfirmDialog } from '@theia/core/lib/browser/dialogs';
import { messageLines } from '../common/message-lines.js';

/** A message as short lines, one sentence each, at most a third of the window wide (`.ownstudio-message`). */
export function messageNode(doc: Document, msg: string): HTMLElement {
    const node = doc.createElement('div');
    node.className = 'ownstudio-message';
    for (const line of messageLines(msg)) {
        const div = doc.createElement('div');
        div.textContent = line;
        node.appendChild(div);
    }
    return node;
}

/** Every confirmation dialog of the app, Theia's own included, writes its message this way. */
export function readableConfirmDialogs(): void {
    const proto = ConfirmDialog.prototype as unknown as { createMessageNode(msg: string | HTMLElement): HTMLElement; node: HTMLElement };
    proto.createMessageNode = function (this: { node: HTMLElement }, msg: string | HTMLElement): HTMLElement {
        return typeof msg === 'string' ? messageNode(this.node.ownerDocument, msg) : msg;
    };
}
