// SPDX-License-Identifier: LGPL-2.1-only
// V12 (Q271): the wiring diagram, rendered and exported with draw.io's own viewer in a hidden Electron window
// (drawio/export.cjs, no network), and opened in draw.io when it is installed.
import { execFile, spawn } from 'child_process';
import { createHash } from 'crypto';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { Canvas } from '../common/canvas-model.js';
import { chooseWiring, fillWiring, Wiring } from '../common/wiring.js';
import type { WiringShown } from '../common/setup-protocol.js';

const here = path.dirname(fileURLToPath(import.meta.url));

/** drawio/ of this package: beside lib/node in a build, under packages/ from the bundled backend. */
export function drawioDir(): string {
    const candidates = [process.env.OWNSTUDIO_DRAWIO_VIEWER, path.resolve(here, '../../drawio'),
        path.resolve(here, '../../../../packages/ownstudio-core/drawio')].filter((x): x is string => !!x);
    const found = candidates.find(dir => fs.existsSync(path.join(dir, 'export.cjs')));
    if (!found) {
        throw new Error(`draw.io's viewer is not where OwnStudio looks: ${candidates.join(', ')}`);
    }
    return found;
}

/** The Electron to run the export in: this one (the backend runs as Electron's Node), or the app's. */
function electron(): string {
    if (process.env.OWNSTUDIO_ELECTRON) {
        return process.env.OWNSTUDIO_ELECTRON;
    }
    if (process.versions.electron) {
        return process.execPath;
    }
    return createRequire(import.meta.url)('electron') as unknown as string;
}

/** draw.io's desktop app, if installed: OWNSTUDIO_DRAWIO, else `drawio` on the PATH or where its packages put it. */
export function drawioApp(): string | undefined {
    if (process.env.OWNSTUDIO_DRAWIO !== undefined) {
        return process.env.OWNSTUDIO_DRAWIO || undefined;
    }
    const onPath = (process.env.PATH ?? '').split(path.delimiter).map(dir => path.join(dir, 'drawio'));
    return [...onPath, '/opt/drawio/drawio', '/snap/bin/drawio', '/Applications/draw.io.app/Contents/MacOS/draw.io',
        path.join(process.env.LOCALAPPDATA ?? '', 'Programs/draw.io/draw.io.exe')]
        .find(file => { try { return fs.statSync(file).isFile(); } catch { return false; } });
}

/** Runs drawio/export.cjs: the filled drawing to each output (.svg, .pdf). */
function exportTo(xml: string, outputs: string[]): Promise<void> {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ownstudio-wiring-'));
    const input = path.join(dir, 'diagram.drawio');
    fs.writeFileSync(input, xml);
    const env = { ...process.env };
    delete env.ELECTRON_RUN_AS_NODE;
    return new Promise<void>((resolve, reject) => {
        execFile(electron(), [path.join(drawioDir(), 'export.cjs'), input, ...outputs], { env, maxBuffer: 4 * 1024 * 1024, timeout: 60000 },
            (error, stdout, stderr) => {
                fs.rmSync(dir, { recursive: true, force: true });
                const line = stdout.split('\n').find(l => l.startsWith('{'));
                const result = line ? JSON.parse(line) as { refused: string[] } : undefined;
                if (result?.refused.length) {
                    reject(new Error(`draw.io's viewer asked the network for ${result.refused.join(', ')}: refused.`));
                } else if (error || !result) {
                    reject(new Error(stderr.split('\n').filter(l => l && !l.startsWith('[')).slice(-3).join(' ') || String(error)));
                } else {
                    resolve();
                }
            });
    });
}

export class WiringDiagrams {
    /** The last SVG of each filled drawing: a canvas edit that changes no label renders nothing. */
    protected readonly rendered = new Map<string, string>();

    constructor(protected readonly boards: () => string) { }

    protected template(board: string, wiring: Wiring): string {
        const file = path.join(this.boards(), board, 'wiring', `${wiring.template}.drawio`);
        if (!fs.existsSync(file)) {
            throw new Error(`No ${wiring.template}.drawio in boards/${board}/wiring.`);
        }
        return fillWiring(fs.readFileSync(file, 'utf8'), wiring.labels);
    }

    protected choose(canvas: Canvas): { board: string; wiring: Wiring } | { reason: string } {
        const choice = chooseWiring(canvas);
        if (!choice.ok) {
            return { reason: choice.reason };
        }
        return { board: canvas.nodes.find(n => n.part === 'twist')!.part, wiring: choice.wiring };
    }

    async show(canvas: Canvas): Promise<WiringShown> {
        const chosen = this.choose(canvas);
        if ('reason' in chosen) {
            return { ok: false, reason: chosen.reason, drawio: !!drawioApp() };
        }
        const xml = this.template(chosen.board, chosen.wiring);
        const key = createHash('sha256').update(xml).digest('hex');
        let svg = this.rendered.get(key);
        if (svg === undefined) {
            const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ownstudio-wiring-svg-'));
            try {
                await exportTo(xml, [path.join(dir, 'diagram.svg')]);
                svg = fs.readFileSync(path.join(dir, 'diagram.svg'), 'utf8');
            } finally {
                fs.rmSync(dir, { recursive: true, force: true });
            }
            this.rendered.clear();
            this.rendered.set(key, svg);
        }
        return { ok: true, template: chosen.wiring.template, title: chosen.wiring.title, labels: chosen.wiring.labels,
            from: 'TWIST, draw.io', svg, drawio: !!drawioApp() };
    }

    /** Writes <setup>/ownstudio/wiring/<template>.<format>; its path. */
    async export(folder: string, canvas: Canvas, format: 'svg' | 'pdf' | 'drawio'): Promise<string> {
        const chosen = this.choose(canvas);
        if ('reason' in chosen) {
            throw new Error(chosen.reason);
        }
        const out = path.join(folder, 'ownstudio', 'wiring', `${chosen.wiring.template}.${format}`);
        fs.mkdirSync(path.dirname(out), { recursive: true });
        const xml = this.template(chosen.board, chosen.wiring);
        if (format === 'drawio') {
            fs.writeFileSync(out, xml);
        } else {
            await exportTo(xml, [out]);
        }
        return out;
    }

    /** The filled drawing, written to the setup and opened in draw.io's desktop app. */
    async edit(folder: string, canvas: Canvas): Promise<string> {
        const app = drawioApp();
        if (!app) {
            throw new Error('draw.io is not installed: get it from drawio.com, then Edit opens the drawing there.');
        }
        const file = await this.export(folder, canvas, 'drawio');
        await new Promise<void>((resolve, reject) => {
            const child = spawn(app, [file], { detached: true, stdio: 'ignore' });
            child.once('error', reject);
            child.once('spawn', () => { child.unref(); resolve(); });
        });
        return file;
    }
}
