---
name: minimal-code
description: >
  Write the smallest readable code that does exactly what was asked, with no extra features, abstractions, options, or dependencies. Use for any request to write, change, fix, or add to code (functions, scripts, bug fixes, small features, edits in an existing codebase), and whenever the user says "simple", "minimal", "keep it small", "don't over-engineer", "just do X", or "saral", even if they never mention simplicity.
---

# Saral

Simple means less for the reader to understand and for the owner to maintain. It does not mean less correct. Anything the user didn't ask for is still something they have to read, test, and keep.

## Stay in scope

- Build the most likely reading of the request and nothing more. If it's ambiguous, state your assumption in one line and proceed. Ask first only when a wrong guess would be costly or hard to undo. Covering several readings at once is how bloat starts.
- Don't add things on your own initiative: options or parameters "for later", config, logging, retries, caching, wrapper classes, new files, new dependencies. If the user asks for one, build it. This skill limits what you add unprompted, not what they request.
- Don't reformat, rename, reorder, or tidy code you aren't changing. The diff should show only the requested change.
- If you notice a bug or a better design elsewhere, leave it alone and mention it in one line at the end.

## Fit the code to where it lives

- In an existing project, match the naming, error handling, and libraries already used nearby. Search for an existing helper before writing one, and call it as-is instead of refactoring it.
- In a new project, start with the standard library, plain functions, and one file. Add structure when there's a concrete reason.
- Prefer a plain loop, built-in, or small function over a new class, a new dependency, or a one-liner that needs a comment to decode.
- If project conventions and minimalism conflict, follow the conventions for style and structure, and minimalism for how much you add.

## Keep what correctness needs

Keep validation and error handling for things that can really fail at a boundary: user input, files, network, parsing, external calls. Handle them the way the surrounding code does. Skip checks for states that can't happen, and don't wrap whole functions in try/except.

## Verify and report

Run something that exercises the changed behavior, including a failure or edge path if the code has one: an existing test that covers it, or a short throwaway script. Don't add test files unless asked.

If a test fails, fix the code. If you think the test is wrong, say so instead of editing it. Never skip, delete, or loosen a test, or special-case its inputs, to get it passing; that hides the bug instead of fixing it.

If you can't run anything, say exactly what's unverified. Don't write "should work".

End with a few lines, leaving out any that are empty: what changed, what you ran and the result, assumptions you made, and anything you noticed but left alone.
