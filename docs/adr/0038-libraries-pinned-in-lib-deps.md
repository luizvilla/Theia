---
status: accepted, to be built in slice 3b
date: 2026-12-13
---

# Libraries stay PlatformIO lib_deps, pinned to a commit; a clone only when the person edits one

Replaces the libraries part of [ADR 0030](0030-setups-are-git-repos.md) (Q327, round 42). ADR 0030 made every library a git submodule in `libs/` so that each timeline dot pins the library commits. Before building it, slice 3b found that no setup holds a library that way: OwnTech's examples list their libraries as PlatformIO `lib_deps` git URLs in `app.ini`, without a commit, and PlatformIO clones them into `.pio/`. Today a dot does not say which library code was built.

## Decision

**Pinned in `lib_deps`, in the setup's own `src/app.ini`** (Q345): Core's `platformio.ini` lists OwnTech's libraries and an example's `app.ini` replaces that list, so OwnStudio writes the pinned list there and never edits Core's file, whose updates then merge cleanly. OwnStudio writes the exact commit into each library's URL (`control_library = https://…/control_library.git#a1b2c3d`). `app.ini` is in the setup's history, so every dot pins the library code, and PlatformIO, the VS Code flow and OwnTech's documentation keep working unchanged.

**A clone only on Edit this library.** When the person wants to change a library, OwnStudio clones it into `libs/<name>` at the pinned commit and points `lib_deps` at it (`symlink://libs/<name>`). That clone has its remotes, branches and pull requests (3b's job D). Its commit is kept with the setup; Share pushes it to the person's fork if no remote has it.

## Considered options

- **Every library a submodule from the start (ADR 0030):** changes how every OwnTech project builds, adds a submodule to every setup, and helps only the few who edit a library.
- **A lock file beside `app.ini`:** a second place for the same fact, which the VS Code build would not read.
- **Unpinned, as today:** restoring a dot may build other library code; the timeline's promise breaks.

## Consequences

- Restoring a dot restores `app.ini`, so the next build fetches the pinned commits; a pin PlatformIO already holds builds offline.
- Updating a library is a change of its pin, one timeline dot, never automatic (as Core updates, Q328).
- Libraries opened for editing keep ADR 0030's remotes, forks and pull requests; the others need none.
