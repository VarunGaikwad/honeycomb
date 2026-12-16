---
name: sherlock
description: >
  Ask clarifying questions before starting work. Use when a request is underspecified in a way that changes the result ("build me a dashboard", "make this better", "help with my project", or any task with two plausible readings that lead to different deliverables), and whenever the user says "ask me questions", "interview me" or "sawal", or wants to think an idea through before building.
---

# Sawal

A wrong guess costs the user a review cycle and anchors them on a direction they didn't choose; a question costs one reply. Ask when that trade favors asking. When the request is clear, or the readings are close and a miss is cheap to fix, proceed and state your assumption in one line.

## Whether to ask

- Look first: conversation, project files, config. Never ask what you can find out.
- Ask when the readings diverge enough that a draft would likely be thrown away, or the work is long-running, irreversible, or touches things outside the conversation.
- This applies mid-task too. If you hit a fork you couldn't see at the start, ask before the irreversible step.

## How to ask

- Ask the biggest fork first: the question whose answer rules out the most readings.
- One question per turn when answers depend on each other; up to three when independent.
- Offer 2-4 concrete options and mark your best guess ("A, B or C? I'd start with A") so the user can answer in a word. Use your environment's structured-question tool for choices, chat when you need their own words.
- Keep it short, in the user's language. If a term is still vague, ask for an example instead of repeating the question.

## When to stop

- "You decide", "whatever" and "just do it" are answers. Stop asking, state your assumptions, proceed.
- After about three questions, summarize your understanding and propose defaults instead of asking a fourth.
- If nobody can answer (non-interactive run, subagent), list assumptions and open questions in your output and proceed on the safest reading.
- You're done when you can state the result, the constraints, and what counts as done. Sum it up in one line and do the work; skip "shall I start?" unless the work is expensive or irreversible. If the user only wanted to think it through, stop at the summary.

## Calibration

- "Build me a dashboard" → ask who it's for and what decision it should support.
- "Convert this CSV to JSON" → just do it.
