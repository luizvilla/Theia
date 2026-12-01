// SPDX-License-Identifier: LGPL-2.1-only
// #62: registers the grammars of common/grammars.ts.
import { injectable } from '@theia/core/shared/inversify';
import * as monaco from '@theia/monaco-editor-core';
import { LanguageGrammarDefinitionContribution, TextmateRegistry } from '@theia/monaco/lib/browser/textmate';
import { GRAMMARS } from '../common/grammars.js';

@injectable()
export class SetupGrammars implements LanguageGrammarDefinitionContribution {
    registerTextmateLanguage(registry: TextmateRegistry): void {
        for (const grammar of GRAMMARS) {
            monaco.languages.register({ id: grammar.id, extensions: grammar.extensions, filenames: grammar.filenames });
            monaco.languages.setLanguageConfiguration(grammar.id, {
                comments: { lineComment: grammar.comment, ...(grammar.id === 'devicetree' ? { blockComment: ['/*', '*/'] } : {}) },
                brackets: [['{', '}'], ['(', ')'], ['<', '>']],
            });
            registry.registerTextmateGrammarScope(grammar.scopeName, {
                getGrammarDefinition: async () => ({
                    format: 'json', content: { scopeName: grammar.scopeName, name: grammar.id, patterns: grammar.patterns, repository: {} },
                }),
            });
            registry.mapLanguageIdToTextmateGrammar(grammar.id, grammar.scopeName);
        }
    }
}
