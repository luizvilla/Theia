// SPDX-License-Identifier: LGPL-2.1-only
// #56: with no room to watch files, OwnStudio says so at start; with room, nothing. Run by file-watching-test.sh,
// which starts the app in a user namespace of its own (its inotify limits are its own: the user's other programs
// lose nothing), once with another process holding every instance first ("short"), once without ("room").
//   tools/storyboard-shots/file-watching-test.sh <port> <setup> [shots dir]
import * as fs from 'node:fs';
import * as path from 'node:path';
import { connect, sleep, waitForWindow } from './cdp.mjs';

const [port, expect, shots = '/data/ownstudio/build/slice2/shots'] = process.argv.slice(2);
fs.mkdirSync(shots, { recursive: true });
const app = await connect(port);
await waitForWindow(app);
let failures = 0;
const check = (ok, line) => { if (!ok) { failures++; } console.log(`${ok ? 'ok  ' : 'FAIL'} ${line}`); return ok; };
const notes = () => app.evaluate(`[...document.querySelectorAll('.theia-notification-toasts .theia-notification-list-item')].map(e => e.textContent.trim())`);
const warning = list => list.filter(t => /no room left to watch files/.test(t));
const started = Date.now();
let seen = [];
for (const end = Date.now() + (expect === "short" ? 40000 : 25000); Date.now() < end && !warning(seen).length; await sleep(500)) {
    seen = await notes();
}
// A second warning would come within a few seconds of the first: look again before counting.
if (warning(seen).length) { await sleep(5000); seen = await notes(); }
const found = warning(seen);
if (expect === 'short') {
    check(found.length === 1, `with every inotify instance held by another program, one warning at start (${found.length} shown) (${Math.round((Date.now() - started) / 1000)} s): "${found[0] ?? ''}"`);
    check(/every inotify instance this user/.test(found[0] ?? '') && /sudo sysctl fs\.inotify\.max_user_watches=524288 fs\.inotify\.max_user_instances=512/.test(found[0] ?? ''),
        'it names what is short and what to do');
} else {
    check(found.length === 0, `with room to watch files, no warning in 25 s${found.length ? `: "${found[0]}"` : ''}`);
}
fs.writeFileSync(path.join(shots, `file-watching-${expect}.png`), await app.screenshot());
console.log(failures ? `${failures} failed` : 'all passed');
app.close();
process.exit(failures ? 1 : 0);
