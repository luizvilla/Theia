// SPDX-License-Identifier: LGPL-2.1-only
// #62: what the trial asked of the Code workbench: links from Build output to the code, completion shown as
// the hover is, and a status bar without clangd's "idle".
import { inject, injectable } from '@theia/core/shared/inversify';
import { FrontendApplicationContribution, StatusBarEntry, StatusBarImpl } from '@theia/core/lib/browser';
import URI from '@theia/core/lib/common/uri';
import * as monaco from '@theia/monaco-editor-core';
import { ILanguageFeaturesService } from '@theia/monaco-editor-core/esm/vs/editor/common/services/languageFeatures.js';
import { StandaloneServices } from '@theia/monaco-editor-core/esm/vs/editor/standalone/browser/standaloneServices.js';
import { WorkspaceService } from '@theia/workspace/lib/browser';
import { doxygenMarkdown } from '../common/doxygen.js';
import { outputPlaces } from '../common/output-links.js';

type Documented = { documentation?: string | { value: string } };

/** In place: the items belong to this request. */
function format(item: Documented | undefined | null): void {
    if (!item?.documentation) {
        return;
    }
    if (typeof item.documentation === 'string') {
        const value = doxygenMarkdown(item.documentation);
        if (value !== item.documentation) { item.documentation = { value }; }
    } else {
        item.documentation = { ...item.documentation, value: doxygenMarkdown(item.documentation.value) };
    }
}

@injectable()
export class CodeToolsContribution implements FrontendApplicationContribution {
    @inject(WorkspaceService) protected readonly workspace: WorkspaceService;

    onStart(): void {
        monaco.languages.registerLinkProvider({ scheme: 'output' }, {
            provideLinks: async model => {
                const root = (await this.workspace.roots)[0]?.resource;
                const links: monaco.languages.ILink[] = [];
                for (let line = 1; root && line <= model.getLineCount(); line++) {
                    for (const place of outputPlaces(model.getLineContent(line))) {
                        const file = /^([A-Za-z]:)?[\\/]/.test(place.path) ? URI.fromFilePath(place.path) : root.resolve(place.path);
                        links.push({
                            range: new monaco.Range(line, place.start + 1, line, place.end + 1),
                            url: file.withFragment(`L${place.line},${place.column}`).toString(),
                            tooltip: 'Open in the editor',
                        });
                    }
                }
                return { links };
            },
        });
        this.formatDocumentation();
    }

    /** Extensions register their providers later: each one is wrapped as it arrives. */
    protected formatDocumentation(): void {
        const features = StandaloneServices.get(ILanguageFeaturesService);
        const completions = features.completionProvider, signatures = features.signatureHelpProvider;
        const registerCompletion = completions.register.bind(completions);
        completions.register = (selector, provider) => {
            const provide = provider.provideCompletionItems.bind(provider);
            provider.provideCompletionItems = async (...args) => {
                const list = await provide(...args);
                list?.suggestions.forEach(format);
                return list;
            };
            const resolve = provider.resolveCompletionItem?.bind(provider);
            if (resolve) {
                provider.resolveCompletionItem = async (...args) => {
                    const item = await resolve(...args);
                    format(item);
                    return item;
                };
            }
            return registerCompletion(selector, provider);
        };
        const registerSignature = signatures.register.bind(signatures);
        signatures.register = (selector, provider) => {
            const provide = provider.provideSignatureHelp.bind(provider);
            provider.provideSignatureHelp = async (...args) => {
                const help = await provide(...args);
                help?.value.signatures.forEach(signature => { format(signature); signature.parameters.forEach(format); });
                return help;
            };
            return registerSignature(selector, provider);
        };
    }
}

/** The status bar says what clangd does, not that it does nothing. */
@injectable()
export class OwnStudioStatusBar extends StatusBarImpl {
    override async setElement(id: string, entry: StatusBarEntry): Promise<void> {
        if (/clangd: idle\b/.test(entry.text ?? '')) {
            return this.removeElement(id);
        }
        return super.setElement(id, entry);
    }
}
