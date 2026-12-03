/**
 * This file can be edited to adjust the ESBuild build process.
 * To reset, delete this file and rerun theia build again.
 */
import { browserOptions, watch } from './gen-esbuild.browser.mjs';
import { nodeOptions } from './gen-esbuild.node.mjs';
import { electronOptions } from './gen-esbuild.electron.mjs';
import esbuild from 'esbuild';

// OwnTech's brand fonts VG5000 and Ronzino are OpenType (.otf); inline them like .ttf.
browserOptions.loader = { ...browserOptions.loader, '.otf': 'dataurl' };
// V5: the C++ reader (tree-sitter) loads its .wasm files from its own folder, so it stays a package of node_modules.
nodeOptions.external = [...(nodeOptions.external ?? []), '@vscode/tree-sitter-wasm'];

const browserContext = await esbuild.context(browserOptions);
const nodeContext = await esbuild.context(nodeOptions);
const electronContext = await esbuild.context(electronOptions);

if (watch) {
    await Promise.all([
        browserContext.watch(),
        nodeContext.watch(),
        electronContext.watch(),
    ]);
} else {
    try {
        await browserContext.rebuild();
        await browserContext.dispose();
        await nodeContext.rebuild();
        await nodeContext.dispose();
        await electronContext.rebuild();
        await electronContext.dispose();
    } catch {
        process.exit(1);
    }
}
