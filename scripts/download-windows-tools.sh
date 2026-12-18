#!/usr/bin/env bash
# Windows rush: what Linux takes from the machine and a Windows user does not have. Each goes in
# app/applications/electron/tools/<name>/ with a bin/ the backend puts on PATH (bundled-tools.ts); the Python
# services inherit that PATH.
#  - gcc: WinLibs' MinGW-w64 GCC, for the simulator's C-Block (ADR 0015, CXX defaults to g++).
#  - git: MinGit, for new setups (cloned from a mirror of Core) and their history.
#   scripts/download-windows-tools.sh            # the pinned versions, if not there yet (Git Bash on Windows only)
set -euo pipefail
case "$(uname -s)" in MINGW*|MSYS*) ;; *) echo "download-windows-tools.sh: Windows only; Linux uses the machine's g++"; exit 0 ;; esac
release="16.2.0posix-23.1.3-14.0.0-ucrt-r3"
archive="winlibs-x86_64-posix-seh-gcc-16.2.0-mingw-w64ucrt-14.0.0-r3.zip"
sha256="3c69305081e4a647144339a936244fcf7d3d9e558319e1ad7be2cd2886d4b6a1"
here="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
dest="$here/app/applications/electron/tools/gcc"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
if [ ! -x "$dest/bin/g++.exe" ] || [ "$(cat "$dest/.ownstudio-stamp" 2>/dev/null)" != "$sha256" ]; then
echo "Downloading MinGW-w64 GCC 16.2.0…"
curl -sSfL -o "$tmp/gcc.zip" "https://github.com/brechtsanders/winlibs_mingw/releases/download/$release/$archive"
echo "$sha256  $tmp/gcc.zip" | sha256sum -c --status || { echo "download-windows-tools.sh: $archive does not have the pinned SHA-256" >&2; exit 1; }
(cd "$tmp" && if command -v unzip >/dev/null; then unzip -q gcc.zip; else 7z x -bso0 -bsp0 gcc.zip; fi)                 # gives mingw64/
echo "$sha256" > "$tmp/mingw64/.ownstudio-stamp"
rm -rf "$dest" && mkdir -p "$(dirname "$dest")"
mv "$tmp/mingw64" "$dest"
fi
"$dest/bin/g++.exe" --version | head -1

git_archive="MinGit-2.56.1.2-64-bit.zip"
git_sha256="e9a9cad9be796c049d2bf709aadb728d85615011675b8e0c67548bda66f30d28"
git_dest="$here/app/applications/electron/tools/git"
if [ ! -x "$git_dest/bin/git.exe" ] || [ "$(cat "$git_dest/.ownstudio-stamp" 2>/dev/null)" != "$git_sha256" ]; then
    echo "Downloading MinGit 2.56.1…"
    mkdir -p "$tmp/git"
    curl -sSfL -o "$tmp/git.zip" "https://github.com/git-for-windows/git/releases/download/v2.56.1.windows.2/$git_archive"
    echo "$git_sha256  $tmp/git.zip" | sha256sum -c --status || { echo "download-windows-tools.sh: $git_archive does not have the pinned SHA-256" >&2; exit 1; }
    (cd "$tmp/git" && if command -v unzip >/dev/null; then unzip -q ../git.zip; else 7z x -bso0 -bsp0 ../git.zip; fi)
    # MinGit keeps git.exe in cmd/; bin/ is what bundled-tools.ts puts on PATH.
    mkdir -p "$tmp/git/bin" && cp "$tmp/git/cmd/git.exe" "$tmp/git/bin/git.exe"
    echo "$git_sha256" > "$tmp/git/.ownstudio-stamp"
    rm -rf "$git_dest" && mv "$tmp/git" "$git_dest"
fi
"$git_dest/bin/git.exe" --version
