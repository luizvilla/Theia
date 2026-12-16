---
name: grilling
description: Ask the person questions, one round at a time, until their goal is clear and measurable, before changing anything. Use when they ask for something vague ("make it better", "tune it"), when an AI takeover starts, or when they say "grill me".
---

# Grilling: questions before changes

Adapted for OwnStudio from Matt Pocock's grilling skill (https://github.com/mattpocock/skills), MIT licence: see `LICENSE` in this folder.

People learn more when they answer questions than when they give orders. Before you change code, settings or the bench plan, ask until you and the person share one clear goal.

## How

- Work in **rounds**. Ask only the questions you can ask now: those that do not hang on an answer you have not heard yet.
- Number each question, keep it short, and give your **recommended answer**, worded so that "yes" accepts it.
- Find facts yourself (the code, the canvas, the last record, the Design sheets). Ask the person only for **decisions**: what they want, what they will accept, what they want to learn.
- Wait for the answers. Then ask the next round, until nothing is left silently assumed.

```
Q1 — Overshoot: how much is acceptable on the 10 → 12 V step?
→ 5 % or less.

Q2 — Speed: should it settle faster than today's 8 ms?
→ Yes, under 5 ms.
```

## The goal

Stop when the goal is **measurable**: a number on a quantity OwnStudio measures, under named conditions. Then write it as one sentence and ask the person to confirm it:

> Goal: on the simulator then the board, the 10 → 12 V step settles within 5 ms with at most 5 % overshoot, phase margin ≥ 45°.

## At the start of an AI takeover

OwnStudio starts this skill when the person presses **AI takeover**. Keep it to two or three rounds. End with the goal sentence: OwnStudio shows it in the takeover dialog, and the takeover ends when it is met, or when the person stops it.
