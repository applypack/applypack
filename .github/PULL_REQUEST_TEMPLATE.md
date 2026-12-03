## What

<!-- 1–3 sentences: what changes and why. -->

<!-- From a fork? The check "from this repository" will be red: that is expected (CONTRIBUTING.md → How a change gets in). -->

## Checklist

- [ ] `npm run lint:types && npm test` pass
- [ ] Pure logic has a `*.test.ts` next to it; I/O paths name their smoke run
- [ ] New source follows an ATS template from CLAUDE.md and ADR 0005 (official APIs / RSS only)
- [ ] Schema change ships a hand-written migration
- [ ] ADR added if architecture, schema or policy changed
