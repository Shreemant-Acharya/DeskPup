# DeskPup development and recovery

These instructions apply to all DeskPup phases, fixes and builds in this checkout. Read `PROGRESS.md`, `CHECKPOINT.md` and `HANDOFF.md` at the start of each development session. Read `Plan.md` when the task depends on the original app behavior. For the current workflow, follow this file over historical instructions in the handoff or plan.

- Keep `PROGRESS.md` as the cumulative phase history. Preserve previous entries.
- Keep `CHECKPOINT.md` as the current task, latest operation and last verified step.
- Keep `HANDOFF.md` as the technical reference. Update it when architecture or an important implementation decision changes, and preserve its history.

## Checkpoint every significant operation

Significant operations include implementation steps, dependency installation, test runs, launches, and packaging. Before starting each, write the phase, task, subtask, files in scope, operation or exact command, expected result, timestamp with timezone, and `IN PROGRESS` status. Retain the last confirmed successful step and its evidence.

As soon as the operation finishes, record the outcome, actual files created or modified, tests run and results, last confirmed successful step, errors or known issues, exact next step, and timestamp. If verification is incomplete, keep the verification step pending. Mark a stage completed only after its implementation and required checks pass. If a task is blocked on permission before an operation starts, use `AWAITING APPROVAL`.

Use exactly these task statuses: `PENDING`, `IN PROGRESS`, `COMPLETED`, `FAILED`, `INTERRUPTED`, `AWAITING APPROVAL`. A checkpoint left `IN PROGRESS` in a later session is a potentially interrupted operation. Verify the actual state before deciding whether it finished.

Write the entire Markdown checkpoint using the same-directory atomic writer from the project root:

```powershell
$checkpoint = @'
<!-- Complete checkpoint using the fields in CHECKPOINT.md. -->
'@
& .\tools\write-checkpoint.ps1 -Content $checkpoint
```

Write the pre-operation checkpoint before starting the command. If using asynchronous tools, record completion only once the result is available. If the helper is unavailable, write UTF-8 to a sibling temporary file, flush and close it, then replace the checkpoint from the same directory. If a crash leaves a `CHECKPOINT.md.*.tmp` file, inspect it alongside the main checkpoint and reconcile both with the working tree.

## When the user types Start

Treat a message consisting of `Start`, ignoring case and surrounding whitespace, as the startup and recovery command for a Codex chat working in DeskPup V1.

1. Read `AGENTS.md`, `PROGRESS.md`, `CHECKPOINT.md` and `HANDOFF.md`. Inspect `git status --short`, the relevant diffs, untracked files and actual file contents. Identify the current phase, last verified step, and any interrupted or pending work.
2. Inspect files named in an interrupted checkpoint for truncation, conflict markers or invalid syntax. Inspect `package.json`, `package-lock.json`, required local dependencies and the Electron executable. Use read-only checks such as `npm ls --depth=0` when available. Inspect relevant installer or archive output under `dist` for incomplete artifacts. A stale installer alone does not block a development launch.
3. Check for DeskPup and Electron processes in the interactive Windows session. Verify executable paths or command lines before attributing a process to DeskPup. If the correct development instance has a usable window, bring it forward when possible and reuse it. If a confirmed stale instance of this checkout blocks launch, stop only that instance and retry. If a confirmed installed DeskPup instance holds the single-instance lock, prefer a graceful quit before launching the dev build. Preserve unrelated applications and processes.
4. Automatically run `npm start` in the project root, using the existing development instance if it is already usable. `Start` authorizes this launch without a separate project-level confirmation. If the host requires its own GUI or command approval, use that prompt and record the outcome. Leave a successful development build running. Verify a usable app window or an equivalent reliable startup signal. A process ID or the command invocation alone is insufficient.
5. If a partial code change or missing dependency prevents startup, capture the exact error and run safe diagnostics. Report the blocker and ask before editing code, reinstalling dependencies or making repairs. Never run `npm run dist` or start an installer on `Start`.
6. Checkpoint the observed results without losing the prior implementation checkpoint or its recovery details. Report the summary below. If the project is up to date, say so and identify the next planned phase. Ask before resuming implementation or entering another phase.

### Startup response

**DeskPup Development Recovery**

- Current phase:
- Last completed task:
- Interrupted task:
- Last checkpoint:
- Modified files:
- Last test results:
- Current application status:
- Known issues:
- Recommended next step:

**Would you like to resume development from the last checkpoint?**

## Recovery boundaries and stage verification

- Preserve verified work and all user changes. Reconcile checkpoints with actual files. Resume from the last verified step and repeat earlier operations only when evidence shows they are incomplete or stale.
- Use read-only diagnostics first. Never automatically reset, revert, commit, push or delete user files. Reinstall dependencies only when necessary and approved.
- After each implementation stage, run its relevant tests and the full `npm test` suite, then verify `npm start`. Record actual results and any limitation in `CHECKPOINT.md`. Update `PROGRESS.md` for verified stages and record the next step. Obtain the user's approval before starting another phase.
