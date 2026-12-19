# Agent Instructions

Before making changes to this repository, read [`SKILLS.md`](./SKILLS.md) for project-specific architecture, implementation details, supported ESC/POS commands, runtime configuration, and known limitations.

## Working Guidelines

- Treat `SKILLS.md` as the primary reference for project-specific technical context.
- Inspect relevant source files before changing behaviour. Do not assume documentation is more current than the implementation.
- Keep `README.md` focused on user-facing setup, usage, configuration, and project overview.
- Keep detailed agent-oriented technical knowledge in `SKILLS.md`.
- When changing parser behaviour or supported ESC/POS commands, update `SKILLS.md` and relevant README sections.
- Preserve existing API contracts unless the task explicitly requires changing them.
- Do not describe logged or parsed printer commands as fully emulated unless the implementation actually simulates their effects.
- Be explicit about unsupported commands, incomplete emulation, and other limitations.
- Run available checks after making changes. If no meaningful automated tests exist, explain what manual verification was performed.
- Avoid adding dependencies or broad refactors unless necessary.

## Source of Truth

The source code is authoritative for current behaviour. Use `SKILLS.md` as the guide to understanding the codebase, and update it when implementation details materially change.
