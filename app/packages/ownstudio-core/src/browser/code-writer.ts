// SPDX-License-Identifier: LGPL-2.1-only
// W12 (ADR 0037, Q314, Q315): the one way a panel other than the canvas writes into main.cpp. Refused while the
// saved code does not read or main.cpp has unsaved changes; otherwise the change is made from the file as it is,
// as one undoable edit of main.cpp's editor (an open editor shows it at once), saved, and kept as a `code` dot on
// the timeline. Writes go one after another.
import URI from '@theia/core/lib/common/uri';
import { inject, injectable } from '@theia/core/shared/inversify';
import { MonacoTextModelService } from '@theia/monaco/lib/browser/monaco-text-model-service';
import { SAVE_FIRST, refusedWhileStale } from '../common/code-reading.js';
import { SetupService, StubResult } from '../common/setup-protocol.js';
import { CodeReadingModel } from './code-reading-model.js';

export type WriteOutcome = { ok: true; line: number } | { ok: false; reason: string };

@injectable()
export class CodeWriter {

    @inject(MonacoTextModelService) protected readonly textModels: MonacoTextModelService;
    @inject(SetupService) protected readonly setups: SetupService;
    @inject(CodeReadingModel) protected readonly code: CodeReadingModel;

    protected queue: Promise<unknown> = Promise.resolve();

    /** Writes what `change` makes of main.cpp's saved text, with `summary` as the dot's sentence. */
    write(folder: string, change: (text: string) => Promise<StubResult>, summary: string): Promise<WriteOutcome> {
        const next = this.queue.then(() => this.writeNow(folder, change, summary));
        this.queue = next.catch(() => undefined);
        return next;
    }

    protected async writeNow(folder: string, change: (text: string) => Promise<StubResult>, summary: string): Promise<WriteOutcome> {
        const state = await this.code.refresh();
        if (state.error) {
            return { ok: false, reason: refusedWhileStale(state.error) };
        }
        const ref = await this.textModels.createModelReference(new URI(`file://${folder}/src/main.cpp`));
        try {
            const model = ref.object;
            if (model.dirty) {
                return { ok: false, reason: SAVE_FIRST };
            }
            await model.sync();
            const before = model.getText();
            const result = await change(before);
            if (!result.ok) {
                return result;
            }
            // One edit over the lines that differ, so the editor's undo takes it back in one step.
            const a = before.split('\n'), b = result.text.split('\n');
            let top = 0;
            while (top < a.length && top < b.length && a[top] === b[top]) { top++; }
            let bottom = 0;
            while (bottom < a.length - top && bottom < b.length - top && a[a.length - 1 - bottom] === b[b.length - 1 - bottom]) { bottom++; }
            const text = model.textEditorModel;
            const endLine = a.length - bottom;          // last changed line of the old text (1-based), may be < top+1 for an insert
            const range = endLine >= top + 1
                ? { startLineNumber: top + 1, startColumn: 1, endLineNumber: endLine, endColumn: text.getLineMaxColumn(endLine) }
                : { startLineNumber: top + 1, startColumn: 1, endLineNumber: top + 1, endColumn: 1 };
            const inserted = b.slice(top, b.length - bottom).join('\n');
            text.pushStackElement();
            text.pushEditOperations([], [{ range, text: endLine >= top + 1 ? inserted : inserted + '\n' }], () => null);
            text.pushStackElement();
            if (model.getText() !== result.text) {
                model.textEditorModel.setValue(before);
                return { ok: false, reason: 'Not written: main.cpp did not come out as expected.' };
            }
            await model.save();
            await this.setups.commitEvent(folder, 'code', summary).catch(error => console.error('main.cpp not committed', error));
            await this.code.refresh();
            return { ok: true, line: result.line };
        } finally {
            ref.dispose();
        }
    }
}
