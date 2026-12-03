// SPDX-License-Identifier: LGPL-2.1-only
// The code index after a real build: with the built setup open, the app indexes it in the background (about a
// minute) and writes compile_commands.json, which the Code workbench's hover and definition need. A run without a
// board closes the app right after the build, before the index ends; this stage keeps it open as a user does.
//   tools/storyboard-shots/run.sh <port> <built setup> tools/acceptance/code_index.mjs <built setup>
import fs from 'node:fs';
import path from 'node:path';
import { connect, sleep, waitForWindow } from '../storyboard-shots/cdp.mjs';

const [port, setup] = process.argv.slice(2);
const app = await connect(port);
await waitForWindow(app);
const database = path.join(setup, 'compile_commands.json');
const started = Date.now();
while (!fs.existsSync(database) && Date.now() - started < 400_000) {
    await sleep(2000);
}
const s = Math.round((Date.now() - started) / 1000);
const ok = fs.existsSync(database);
console.log(`${ok ? 'ok  ' : 'FAIL'} the open setup is indexed in the background (compile_commands.json after ${s} s)`);
await sleep(3000);
app.close();
process.exit(ok ? 0 : 1);
