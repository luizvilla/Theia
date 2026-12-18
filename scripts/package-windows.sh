#!/usr/bin/env bash
# Windows rush: a portable OwnStudio folder for a Windows trial (not the installer of #5 yet).
# Runs in Git Bash on Windows after `npm run build` and the three download scripts. It copies the
# source tree's layout the app reads at run time (the setup reader in packages/ownstudio-core/lib, the
# boards, the plugins folder), Electron, and a launcher, into dist/OwnStudio, then zips it.
#   scripts/package-windows.sh
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
out="$here/dist/OwnStudio"
rm -rf "$here/dist" && mkdir -p "$out/app/applications" "$out/app/packages/ownstudio-core" "$out/app/node_modules/@vscode"
electron="$here/app/applications/electron"
mkdir -p "$out/app/applications/electron"
for part in lib plugins boardpacks resources tools package.json; do
    cp -r "$electron/$part" "$out/app/applications/electron/"
done
find "$out/app/applications/electron/lib" -name '*.map' -delete
cp -r "$here/app/packages/ownstudio-core/lib" "$here/app/packages/ownstudio-core/package.json" "$out/app/packages/ownstudio-core/"
cp -r "$here/app/node_modules/@vscode/tree-sitter-wasm" "$out/app/node_modules/@vscode/"
mkdir -p "$out/app/node_modules/electron"
cp -r "$here/app/node_modules/electron/dist" "$out/app/node_modules/electron/"
# Windows shows a program's own name in the taskbar's menu, Task Manager and Alt+Tab: electron.exe says "Electron".
# It becomes OwnStudio.exe, with OwnStudio's name, version and icon written into it (rcedit, in a throwaway folder).
exe="$out/app/node_modules/electron/dist"
mv "$exe/electron.exe" "$exe/OwnStudio.exe"
tools="$(mktemp -d)"
(cd "$tools" && npm init -y > /dev/null && npm install --silent --no-audit --no-fund rcedit@4.0.1 > /dev/null)
version="$(node -p "require('$(cygpath -m "$here")/app/applications/electron/package.json').version")"
EXE="$(cygpath -w "$exe/OwnStudio.exe")" ICO="$(cygpath -w "$here/app/applications/electron/resources/icons/ownstudio.ico")" VERSION="$version" \
    node -e "require('$(cygpath -m "$tools")/node_modules/rcedit')(process.env.EXE, {
        icon: process.env.ICO, 'file-version': process.env.VERSION, 'product-version': process.env.VERSION,
        'version-string': { ProductName: 'OwnStudio', FileDescription: 'OwnStudio', CompanyName: 'OwnTech Foundation',
            InternalName: 'OwnStudio', OriginalFilename: 'OwnStudio.exe', LegalCopyright: 'LGPL-2.1' } })
        .then(() => console.log('OwnStudio.exe: name, version and icon written'), e => { console.error(e); process.exit(1); })"
rm -rf "$tools"
cp -r "$here/boards" "$out/boards"
find "$out/boards" -name '__pycache__' -prune -exec rm -rf {} +
cat > "$out/OwnStudio.cmd" <<'CMD'
@echo off
rem OwnStudio (Windows trial build). Starts the app from this folder.
set ELECTRON_RUN_AS_NODE=
cd /d "%~dp0app\applications\electron"
start "" "%~dp0app\node_modules\electron\dist\OwnStudio.exe" . --plugins=local-dir:plugins %*
CMD
cp "$electron/resources/trial-guide.html" "$out/START HERE.html"
cp -r "$electron/resources/claude-skill" "$out/claude-skill"     # for her own Claude Code (START HERE, section 6)
printf 'OwnStudio, Windows trial build\ncommit %s\nbuilt %s\n' "$(git -C "$here" rev-parse --short HEAD)" "$(date -u +%FT%TZ)" > "$out/VERSION.txt"
(cd "$here/dist" && 7z a -tzip -mx=5 -bso0 OwnStudio-windows.zip OwnStudio)
du -sh "$out" "$here/dist/OwnStudio-windows.zip"
