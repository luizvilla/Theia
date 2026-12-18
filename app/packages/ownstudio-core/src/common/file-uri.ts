// SPDX-License-Identifier: LGPL-2.1-only
// Windows rush: a file URI from a path the backend gave. `file://${path}` breaks on Windows (C: becomes the URI's
// authority, and the backend then reads \\c:\...); URI.fromFilePath knows both kinds of path.
import URI from '@theia/core/lib/common/uri';

/** The file URI of `folder`, then of `rest` inside it ('src/main.cpp': forward slashes, as in a URI). */
export function fileUri(folder: string, rest?: string): URI {
    const base = URI.fromFilePath(folder);
    return rest ? base.resolve(rest) : base;
}

/** True for an absolute path on any system: /home/..., C:\... or C:/..., \\server\share. */
export function isAbsolutePath(path: string): boolean {
    return /^(\/|[a-zA-Z]:[\\/]|\\\\)/.test(path);
}
