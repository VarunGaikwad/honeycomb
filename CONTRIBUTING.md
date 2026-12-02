# Contributing to Honeycomb

- Search [existing issues](https://github.com/VarunGaikwad/honeycomb/issues) before opening a bug report or feature request. Report suspected security vulnerabilities [privately](SECURITY.md).
- Keep pull requests focused. For behavior changes, add or update tests and document any user-facing changes.
- Read [AGENTS.md](AGENTS.md) for the code layout and project conventions. Changes to permission or approval behavior should include tests for both allowed and denied cases.

For local checks, use Node.js 24 and make `rg` (ripgrep) available on your `PATH`:

```bash
npm ci
npm run typecheck
npm test
```

Describe what you changed, how you verified it, and any checks you couldn't run. Remove secrets and private data from logs, screenshots, and test fixtures before sharing.

Participation is governed by the [Code of Conduct](CODE_OF_CONDUCT.md).
