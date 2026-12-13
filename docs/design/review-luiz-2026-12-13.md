# Review of slice-3-storyboards.html

Reviewer: Luiz · 2026-12-13 · frames 31,45-47

## Overall

maybe this could all be part of the setup, libraries and then a handful of buttons, a little bit like settings in ubuntu where we choose libraries and then inside there are the parameters...
  - Answer: Yes. One **Setup settings** window (Setup → Settings…, or the gear beside LIBRARIES in the file list), sections on the left: Libraries, Updates, Sharing, People. Each section is a few rows with a switch or one button; the details (commits, remotes) only on hover. Frames 31, 45–47 redrawn that way.

## Frame 31: Libraries, pinned (round 42)

- Marks: Look + · Clarity −
- Comment: the table seems difficult to understand. the buttons onthe right are not aligned. I think the pinned to is not necessary, it is a more advanced view of the problem.  / how do we get here? via  a menu?
  - Answer: Redrawn as Settings › Libraries: one row per library, a switch to use it, a one-line description, a status chip. Pinned to is gone from the view: it shows on hover (ⓘ), as you say it is the advanced view. No button column any more; Edit this library is in each row's ⋯ menu. Reached from Setup → Settings… and the gear beside LIBRARIES.

## Frame 45: Share a setup on GitHub (Q330)

- Marks: Look −− · Clarity −
- Comment: this could be boiled down to a button and a sldier: slider= public or private. button share.  / the excess data can be a hover detailing what things are
  - Answer: Redrawn as Settings › Sharing: a Private / Public switch and one Share button; once shared, the link with a copy button. What is shared (canvas, firmware, reports, not the records) and where it goes are a hover on ⓘ.

## Frame 46: Open a colleague's setup (Q330)

- Marks: Look −− · Clarity −−
- Comment: I need to add the seupt by hand?  / this means copy-paste an adress?  / this should be something way more straight forwards, such as  / 1. add a repo on github (or support some by default) / 2. open on github, which fetches automatically and proposes whatever it is to open in a sort of gallery with comments
  - Answer: Redrawn: File → Open from GitHub… is a gallery. Settings › People lists whose setups you follow: OwnTech by default, then people added once by their GitHub name. The gallery fetches their shared setups by itself and shows each as a card: a picture of its canvas, its name, the author, the comment they wrote when sharing, the board, when. Click a card to open it; nothing is copied or pasted. This changes Q335: new question in round 44 for the comment written on Share.

## Frame 47: A Core update, applied by the person (Q328)

- Marks: Look − · Clarity −−
- Comment: This should be a simple line with the buttons "look for updates"
  - Answer: Redrawn as Settings › Updates: one line for Core and one for the libraries, each with its state (up to date, checked when) and one button, Look for updates; when there is one, the button becomes Update. The list of commits is a hover.
