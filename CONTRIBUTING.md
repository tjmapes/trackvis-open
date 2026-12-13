# Contributing to TrackVis

Thanks for helping make TrackVis better. This project is licensed under the [AGPL-3.0](./LICENSE); by submitting a contribution you agree that it is licensed under the same terms.

Please read the [Code of Conduct](./CODE_OF_CONDUCT.md). Be kind.

## Getting set up

```bash
npm install          # Node 20+ and FFmpeg on PATH required
npm run dev          # http://localhost:5173 — no env vars needed
npm test             # fast, DOM-free unit tests (node --test)
npm run test:e2e     # Playwright browser tests (slower)
```

No configuration is needed: with no environment variables the whole editor and export run locally. You don't need an account with any outside service to contribute.

## Where to start

- Browse open issues, especially those labelled **good first issue**.
- For anything bigger than a small fix, **open an issue first** so we can agree on the approach before you spend time on it.
- Templates are plain JSON in `public/templates/` — adding one is a great first contribution.

## Code structure rules

These are enforced by `tests/module-budget.test.js`, not by good intentions. Read the "Code structure rules" section of [CLAUDE.md](./CLAUDE.md) (it is written for AI assistants but applies to everyone). The short version:

1. **New logic goes in a module, not in `public/main.js`.** That file is under a line budget that only goes down.
2. **Anything that can be DOM-free must be DOM-free**, so it can be unit-tested with `node --test`.
3. **Write the pure module and its tests before wiring it into the UI.**
4. Prefer passing data over passing lots of injected functions.
5. Verify with a unit test, not a browser, whenever the question allows it.

## Pull requests

- Branch from `main`; keep PRs focused on one change.
- Run `npm test` before pushing. It must pass.
- Add or update tests for behaviour changes.
- Don't commit secrets, `.env` files, or user data.
- Describe *why* in the PR, not just what.

## Security issues

Please don't open public issues for vulnerabilities — see [SECURITY.md](./SECURITY.md).
