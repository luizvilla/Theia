// SPDX-License-Identifier: LGPL-2.1-only
// V12 (Q271): renders a filled .drawio with draw.io's own viewer (viewer-static.min.js, Apache-2.0, beside this file)
// in a hidden Electron window, and writes it as SVG or PDF. No network: every request that is not a file or data
// URL is refused and named on stderr, and the export fails if there was one.
//   electron export.cjs <in.drawio> <out.svg|out.pdf> [...more outputs]
// Prints one JSON line: { "written": [...], "refused": [...], "width": w, "height": h }.
'use strict';
const { app, BrowserWindow, session } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const [input, ...outputs] = process.argv.slice(process.argv.findIndex(a => path.resolve(a) === __filename) + 1);
const fail = message => { process.stderr.write(`${message}\n`); app.exit(1); };
if (!input || !outputs.length) {
    fail('usage: electron export.cjs <in.drawio> <out.svg|out.pdf>...');
}

app.commandLine.appendSwitch('disable-gpu');
app.disableHardwareAcceleration();
const refused = [];

app.whenReady().then(async () => {
    session.defaultSession.webRequest.onBeforeRequest((details, callback) => {
        const ok = /^(file|data|blob|about|chrome|devtools):/.test(details.url);
        if (!ok) { refused.push(details.url); }
        callback({ cancel: !ok });
    });
    const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'ownstudio-wiring-'));
    const xml = fs.readFileSync(input, 'utf8');
    const page = path.join(dir, 'page.html');
    fs.writeFileSync(page, `<!DOCTYPE html><html><head><meta charset="utf-8">
<style>html,body{margin:0;background:#fff}</style>
<script>window.mxLoadResources=false;window.mxLoadStylesheets=false;window.DRAWIO_PUBLIC_BUILD=true;</script>
<script src="${pathToFileURL(path.join(__dirname, 'viewer-static.min.js'))}"></script>
<script src="${pathToFileURL(path.join(__dirname, 'stencils-twist.min.js'))}"></script></head>
<body><div id="d"></div><script>
window.render = function (xml) {
    var div = document.getElementById('d');
    var viewer = new GraphViewer(div, mxUtils.parseXml(xml).documentElement, { highlight: 'none', nav: false, toolbar: null, border: 10, resize: true, lightbox: false });
    var b = viewer.graph.getGraphBounds();
    var svg = viewer.graph.getSvg('#ffffff', 1, 10, true, null, true, null, null, null, null, null, 'light');
    return { svg: mxUtils.getXml(svg), width: Math.ceil(b.width + 20), height: Math.ceil(b.height + 20) };
};
</script></body></html>`);
    const win = new BrowserWindow({ show: false, width: 1600, height: 900, webPreferences: { offscreen: true, sandbox: true, contextIsolation: false } });
    await win.loadFile(page);
    const shown = await win.webContents.executeJavaScript(`render(${JSON.stringify(xml)})`);
    const written = [];
    // The SVG, alone in a page of its own size: the PDF is printed from it, as a reader opens it.
    const svgFile = path.join(dir, 'diagram.svg');
    fs.writeFileSync(svgFile, shown.svg);
    const svgPage = path.join(dir, 'svg.html');
    fs.writeFileSync(svgPage, `<!DOCTYPE html><html><head><meta charset="utf-8"><style>@page{size:${shown.width}px ${shown.height}px;margin:0}
html,body{margin:0;background:#fff}img{display:block}</style></head><body><img src="diagram.svg" width="${shown.width}" height="${shown.height}"></body></html>`);
    await win.setContentSize(shown.width, shown.height);
    await win.loadFile(svgPage);
    await win.webContents.executeJavaScript('document.images[0].decode().then(() => true)');
    for (const out of outputs) {
        const ext = path.extname(out).toLowerCase();
        if (ext === '.svg') {
            fs.writeFileSync(out, shown.svg);
        } else if (ext === '.pdf') {
            fs.writeFileSync(out, await win.webContents.printToPDF({ printBackground: true, preferCSSPageSize: true, margins: { marginType: 'none' } }));
        } else {
            throw new Error(`cannot write ${out}: SVG or PDF only`);
        }
        written.push(out);
    }
    fs.rmSync(dir, { recursive: true, force: true });
    process.stdout.write(`${JSON.stringify({ written, refused, width: shown.width, height: shown.height })}\n`);
    app.exit(refused.length ? 2 : 0);
}).catch(error => fail(error && error.stack || String(error)));
