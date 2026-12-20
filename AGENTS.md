# Rules for AI coding agents (and humans)

Read before changing anything: `docs/architecture.md`, `docs/TECH_STACK.md`, `docs/adr/`.

1. **Locked stack.** Do not add, remove or upgrade any dependency, tool, service or GitHub Action that is not in `tech-stack.json`. If you think one is needed, stop and ask the project owner first (ADR 0005). `pnpm stack:check` fails CI otherwise.
2. **Sim packages are pure.** `core, maps, flight, hands, hit, props, perception, ai-human, ai-fly, replay, sim, net` never import three.js, React, DOM or input code, and never use `Math.random`, `Date.now`, `performance` or `Math.sin/cos/...` (use `@hvf/core` dmath and `SeededRng`).
3. **AI is fair by construction.** `ai-human` and `ai-fly` import only `@hvf/core` and `@hvf/perception`, read `PerceptionSnapshot`, write `Command`.
4. **Everything enters through Command.** Never let a controller write World State directly.
5. **System order is fixed** (`SYSTEM_PHASES` in core). Changing it needs an ADR.
6. **No fake features.** A stub must say it is a stub and change nothing. Never mark work done without a test that proves it; gate criteria are in the GDD/TDD doc, section 5.
7. Before pushing: `pnpm verify` (stack check, format, lint, typecheck, tests, build, bundle size). E2E: `pnpm test:e2e`.
8. **Only two branches: `main` and `develop`.** Never create, push or open a PR from any other branch (no feature, `claude/...`, `fix/...` or tag-like branches). Work lands on `develop`; `main` is updated from `develop` only when the owner says so. This is the owner's rule.
9. Code, identifiers and commit messages in English; docs for the owner in Vietnamese.
