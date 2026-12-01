// SPDX-License-Identifier: LGPL-2.1-only
// #50: Theia's bridge for extensions' inlay hints (clangd's, in C++ files) passes the plugin
// host's rejection straight to Monaco. When a restore swaps the open file, clangd's pending
// requests are cancelled and come back rejected with the plugin host's cancelled token, which
// Monaco rethrows as an uncaught error. A cancellation now yields no hints; Monaco then sees
// its own token cancelled and drops the request, as it does for every cancelled request.
import { LanguagesMainImpl } from '@theia/plugin-ext/lib/main/browser/languages-main';
import { isCancellation } from '../common/cancellation.js';

type Provider = ReturnType<LanguagesMainImpl['createInlayHintsProvider']>;

const QUIET = ['provideHover', 'provideDocumentHighlights', 'provideLinks', 'provideCodeLenses', 'resolveCodeLens', 'provideDocumentSymbols',
    'provideFoldingRanges', 'provideSelectionRanges', 'provideDocumentColors', 'provideCodeActions', 'provideSignatureHelp'];

/** Once, when the frontend module loads. */
export function dropCancelledInlayHints(): void {
    const proto = LanguagesMainImpl.prototype as LanguagesMainImpl & { ownstudioCancellation?: boolean };
    if (proto.ownstudioCancellation) {
        return;
    }
    const theirs = proto.createInlayHintsProvider;
    proto.createInlayHintsProvider = function (this: LanguagesMainImpl, handle: number): Provider {
        const provider = theirs.call(this, handle);
        const provide = provider.provideInlayHints.bind(provider);
        provider.provideInlayHints = async (model, range, token) => {
            try {
                return await provide(model, range, token);
            } catch (error) {
                if (isCancellation(error, token)) {
                    return undefined;
                }
                throw error;
            }
        };
        return provider;
    };
    // #68: the same rejection comes back from the other requests an editor makes on its own when it closes or
    // its workbench is left (links, symbols, folding, highlights, code lenses…). All of them may have no answer.
    const bridge = LanguagesMainImpl.prototype as unknown as Record<string, (...args: unknown[]) => unknown>;
    for (const name of QUIET) {
        const ask = bridge[name];
        if (typeof ask !== 'function') {
            continue;
        }
        bridge[name] = async function (this: unknown, ...args: unknown[]): Promise<unknown> {
            try {
                return await ask.apply(this, args);
            } catch (error) {
                if (isCancellation(error, args[args.length - 1] as { isCancellationRequested: boolean } | undefined)) {
                    return undefined;
                }
                throw error;
            }
        };
    }
    proto.ownstudioCancellation = true;
}
