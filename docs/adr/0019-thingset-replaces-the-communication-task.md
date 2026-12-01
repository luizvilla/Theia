# ThingSet replaces each firmware's own communication task; the rest of the code stays specific

Every mission firmware talks to the computer through ThingSet instead of its own communication task (the OwnTech examples use single-character serial menus). The control and application code stays specific to each mission, as in the examples. This gives one standard way to exchange data with the board, which is the controller block's interface with the environment, without forcing a single generic firmware. A generic, configure-only firmware was considered (Core4's tester) and rejected as the mission basis, because students must have firmware code to iterate on. Data objects are shown as an editable table, and adding a row generates a new data object in the firmware.

## Amendment (2026-12-01, round 34, Q273)

OwnTech's classic examples keep their serial menus, so OwnStudio supports two **data links**: ThingSet, and serial text (values printed as text, commands as single characters), shown with the same widgets. ThingSet stays what captures, procedures and the buck example use. Serial text comes in slice 3.

A character can switch the converter on (`p` in 24 examples) outside the runner's power token. So a character marked as a power command goes through the Lab checklist and the confirmation dialog; in an example nobody has marked, every character counts as a possible power command until the user confirms once per session; the AI tab's agents never send characters.
