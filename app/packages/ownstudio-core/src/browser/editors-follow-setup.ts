// SPDX-License-Identifier: LGPL-2.1-only
// #59: when the setup is put somewhere else (an example loaded, a restore, another branch), open editors
// show the files that are there now: an editor whose file is gone closes, the others are read again from
// disk. Their text was saved, and kept as a dot, before the move (TimelineModel.move).
import { inject, injectable } from '@theia/core/shared/inversify';
import { ApplicationShell, FrontendApplicationContribution, NavigatableWidget } from '@theia/core/lib/browser';
import { nls } from '@theia/core/lib/common/nls';
import { EditorManager } from '@theia/editor/lib/browser';
import { FileService } from '@theia/filesystem/lib/browser/file-service';
import { MonacoEditorModel } from '@theia/monaco/lib/browser/monaco-editor-model';
import { TimelineModel } from './timeline-model.js';

@injectable()
export class EditorsFollowSetup implements FrontendApplicationContribution {
    @inject(TimelineModel) protected readonly timeline: TimelineModel;
    @inject(EditorManager) protected readonly editors: EditorManager;
    @inject(FileService) protected readonly files: FileService;
    @inject(ApplicationShell) protected readonly shell: ApplicationShell;

    /** Theia's mark on a tab whose file was deleted (FileSystemFrontendContribution). */
    protected readonly deletedSuffix = `(${nls.localizeByDefault('Deleted')})`;
    protected recheck: ReturnType<typeof setTimeout> | undefined;

    onStart(): void {
        this.timeline.onDidMove(event => event.waitUntil(this.follow()));
        // A checkout deletes and writes files again. On a busy machine Theia can see the delete without the add
        // (one batch holding both, or the add reported as a change) and keep the tab "(Deleted)" for good,
        // although the file is there (#59's test, 2026-12-03). Any file event rechecks the marked tabs.
        this.files.onDidFilesChange(() => {
            clearTimeout(this.recheck);
            this.recheck = setTimeout(() => void this.unmarkExisting(), 300);
        });
    }

    /** Tabs marked deleted whose file exists get their own name back. */
    protected async unmarkExisting(): Promise<void> {
        for (const [uri, widget] of NavigatableWidget.get(this.shell.widgets)) {
            const label = widget.title.label;
            if (uri.scheme === 'file' && label.endsWith(this.deletedSuffix) && await this.files.exists(uri)) {
                widget.title.label = label.slice(0, -this.deletedSuffix.length);
            }
        }
    }

    protected async follow(): Promise<void> {
        await Promise.all(this.editors.all.map(async widget => {
            const uri = widget.editor.uri;
            if (uri.scheme !== 'file') {
                return;
            }
            if (!await this.files.exists(uri)) {
                await this.shell.closeWidget(widget.id, { save: false });
            } else if (widget.editor.document instanceof MonacoEditorModel) {
                await widget.editor.document.revert();
            }
        })).catch(error => console.error('an editor did not follow the setup', error));
        await this.unmarkExisting();
    }
}
