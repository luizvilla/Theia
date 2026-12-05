#!/usr/bin/env bash
# SPDX-License-Identifier: LGPL-2.1-only
# #56: OwnStudio's start-up warning when the computer has no room to watch files, and its silence when there is room.
# Each run is in a user namespace of its own (unshare -U -r): its inotify limits are its own, so taking every
# instance there takes none from the user's other programs (VS Code, Nextcloud).
#   tools/storyboard-shots/file-watching-test.sh <port> <setup> [shots dir]
set -u
port="$1"; setup="$2"; shots="${3:-/data/ownstudio/build/slice2/shots}"
here="$(cd "$(dirname "$0")" && pwd)"
status=0
# 1. "short": another program holds every instance of the namespace before OwnStudio starts.
unshare -U -r bash -c '
    echo 40 > /proc/sys/user/max_inotify_instances
    python3 -c "import ctypes, time; l = ctypes.CDLL(None); [l.inotify_init() for _ in range(64)]; time.sleep(600)" & holder=$!
    sleep 1
    "$0/run.sh" "$1" "$2" "$0/file-watching-test.mjs" short "$3"; s=$?
    kill $holder; exit $s' "$here" "$port" "$setup" "$shots" || status=1
# 2. "room": the same namespace limits, nobody holding them.
unshare -U -r bash -c '
    echo 512 > /proc/sys/user/max_inotify_instances
    "$0/run.sh" "$1" "$2" "$0/file-watching-test.mjs" room "$3"' "$here" "$port" "$setup" "$shots" || status=1
exit $status
