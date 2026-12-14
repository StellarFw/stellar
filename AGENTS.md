# AGENTS.md

## Verification

- Use Deno 2 from the repo root (`nix develop` provides it). CI installs dependencies with `deno install` using `deno.lock`. The README and contributing guide describe the old Node/npm workflow: there is no `npm test` script, and `npm run build` references a missing `tsconfig.json` via `tsconfig.build.json`.
- Use `deno task test` for local runtime tests. Scope it to `deno task test src` for colocated unit tests, or pass a file and optionally `--filter 'suite name'`. The task supplies permissions and `--no-check`; CI's `deno test --allow-all --coverage=cov/` also type-checks and currently reports existing errors.
- Engine suites currently fail on the missing `src/common/lib/fs.ts`; `git check-ignore -v src/common/lib/fs.ts` shows that `.gitignore`'s `lib/` rule catches nested source directories too. Root `lib/` is build output, not the source to edit.
- CI uses `deno fmt --check` and `deno lint`, not ESLint. Both have existing repo-wide failures; scope checks to changed files for unrelated work. Prefer explicit `.ts`/`.js` relative imports even though `deno.json` enables `sloppy-imports` for older code.

## Engine and fixtures

- `src/engine.ts` is the runtime entry point. It bootstraps utils/config first, then discovers satellites and runs `load`, `start`, and `stop` in ascending phase-specific priority on the shared `api`. Trace action dispatch through `src/satellites/actions.ts` and `src/satellites/actionProcessor.ts`.
- `example/` is the app fixture for `tests/`, resolved from the working directory. `manifest.json` selects modules; config merges core defaults, module configs, then app config. The engine reads `STELLAR_ENV`, not `NODE_ENV`; `buildTestEngine()` in `tests/utils.ts` sets `STELLAR_ENV=test` to select test overrides and skip app npm installation. Redis is mocked unless `REDIS_HOST` is set or `FAKEREDIS=false`.
