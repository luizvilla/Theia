// SPDX-License-Identifier: LGPL-2.1-only
// #59: when the setup is put somewhere else (an example loaded, a restore, another branch), open editors
// show the files that are there now: an editor whose file is gone closes, the others are read again from
// disk. Their text was saved, and kept as a dot, before the move (TimelineModel.move).
import { inject, injectable } from '@theia/core/shared/inversify';
import { ApplicationShell, FrontendApplicationContribution } from '@theia/core/lib/browser';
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

    onStart(): void {
        this.timeline.onDidMove(event => event.waitUntil(this.follow()));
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
    }
}
