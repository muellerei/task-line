<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/banner-dark.svg">
    <img src="docs/images/banner-light.svg" width="900" alt="task-line: one clean line per task list above the Claude Code prompt">
  </picture>
</p>

<p align="center">
  <a href="https://github.com/muellerei/task-line/releases"><img src="https://img.shields.io/github/v/release/muellerei/task-line?style=flat-square" alt="Release"></a>
  <a href="LICENSE"><img src="https://img.shields.io/github/license/muellerei/task-line?style=flat-square" alt="License: MIT"></a>
  <a href="https://github.com/muellerei/task-line/commits/main"><img src="https://img.shields.io/github/last-commit/muellerei/task-line?style=flat-square" alt="Last commit"></a>
</p>

One clean line per task list above the Claude Code prompt, filled from Claude's own todo tools. You do not operate it.

Nothing on the line is made up or measured by the mod: it reads the todo list that Claude Code keeps for the work. It is a Claude Code mod (a plugin of function hooks).

It also shows what Claude has running in the background: a shell command, a subagent or a monitor, each with what Claude called it. A row appears when a call of Claude starts one and goes when the host reports its end. In the terminal Claude Code shows these only as a count in its footer and in `/tasks`, so they are easy to lose sight of while they keep running. See [Background tasks](#background-tasks).

New here? Ideas, questions and a quick "works on my setup" are all welcome. Here's how: [CONTRIBUTING.md](CONTRIBUTING.md).

```text
● Write the tests    ━━━━━━━━━━━━━━━━━━━━────────────────────  2/5   40%
? Ship it            ━━━━━━━━━━━━━━━━━━━━────────────────────  2/5   40%  needs you
✕ Fix the build      ━━━━━━━━━━━━━━━━━━━━────────────────────  2/5   40%  npm test failed
✓ Done               ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━  5/5  100%
```

## What you see

A line shows the task Claude is working on, a bar that grows with finished tasks, the count and the percent. It turns yellow with `needs you` while Claude waits for your answer to a question, red with the name of the check when a test or build command fails, and green when the list is finished. A finished list goes away after the time `lingerSeconds` sets (see [Settings](#settings)).

Cut from real terminal screenshots (dark theme, fullscreen, so the `×` button shows):

**Working on a task**

![A line while Claude works on a task](docs/state-working.png)

**A check failed**

![The line turns red and names the failed check](docs/state-failed.png)

**Claude waits for your answer** (drawn above the question dialog, which has no `×`)

![The line turns yellow while Claude waits for an answer](docs/state-waiting.png)

**Finished** (the success color is blue in this theme)

![A finished list](docs/state-done.png)

### Background tasks

Work that Claude starts in the background keeps running after the answer ends: a long build, a test run in watch mode, a subagent, a monitor that waits for events. Claude Code shows it in the terminal only as a count in its footer (`1 shell`) and in `/tasks`, and a task that is not on screen is easy to forget. The line names each one.

While work runs in the background (a shell command started with `run_in_background` or moved there, a subagent, a monitor), up to two more rows stand under the lists, or alone when there is no list: one row per task, with what Claude called it and the kind, for the first two tasks of the list, as a rule the ones that have run longest, and so the ones easiest to forget. A task joins the list when the call that starts it is answered, so a command that moves to the background later stands behind a task started after it. At the end of an answer the order of the host applies. When more run, the second row ends on `+N` for the tasks not shown.

```text
↻ Run a 90-second background wait as… shell
↻ Count to three slowly subagent +2
```

A task that comes without a description shows its kind in the description's place. So does a task whose description equals its command, which is what the host sends when Claude gave none. The command of a task is never shown, and neither is a description equal to it. Anything else Claude writes into a description is in the row, a command included. In a narrow window the description gives way first, then the kind; `+N` is never cut.

A row appears when the call that starts a `Bash`, `Agent` or `Monitor` task is answered, also while Claude is still answering, and when Claude continues a finished subagent with `SendMessage`. It goes when the host reports the end of the task (finished, failed, stopped or expired) or when Claude stops it, and the next running task moves up. At the end of each answer the rows are replaced by the list of the host; an answer you stop with Esc brings no such list, so the rows stay as they are. A row has no bar, no percent and no `×`, and it never goes away on a timer: a task that is still running is not finished, and a forgotten one is what the row is for. `/task-line` hides it with the rest of the line. The cases where a row is missing or stays too long are under [Behavior and limits](#behavior-and-limits).

## Install

Run these inside Claude Code:

```text
/plugin marketplace add muellerei/task-line
/plugin install task-line@muellerei-mods
```

Or from a shell: `claude plugin marketplace add muellerei/task-line`, then `claude plugin install task-line@muellerei-mods`. Then run `/reload-plugins`. The line needs a todo list to read: see [Requirements](#requirements).

To update, run these in a shell, in this order, and restart Claude Code:

```bash
claude plugin marketplace update muellerei-mods
claude plugin update task-line@muellerei-mods
```

The second command alone can report that the old version is the latest, because it compares with the local copy of the marketplace. The first command refreshes that copy.

## Requirements

- **Claude Code 2.1.287 or later.** Mods are on by default from that version (an administrator can switch them off). Tested with 2.1.327. The report of Claude Code about a failure that an exit code of 0 hides was seen from 2.1.334 on (measured with 2.1.354, 2.1.357 and 2.1.358, not with 2.1.327): before that only the output tells it.
- **For a background row that goes as soon as its task ends: Claude Code that reports the end on its message queue.** Measured with 2.1.314, 2.1.327 and 2.1.358. The minimum version 2.1.287 reports nothing there: a row goes when the answer ends, also the row of a task that finished long before. The list at the end of an answer (`background_tasks` of the `Stop` input) comes with every supported version (measured with 2.1.287, 2.1.314, 2.1.327 and 2.1.358).
- **A todo list that Claude keeps.** The mod only shows lists Claude already writes and creates none itself, on purpose: a model does not use a substitute tool unless told to. Without a list the line stays empty.

| Your setup | Todo list? | What to do |
|---|---|---|
| Claude 3.x, Opus 4 to 4.7, Sonnet 4 to 4.6, Haiku 4.5 | yes, by default | nothing |
| Background and cloud sessions, any model | yes | nothing |
| Desktop app (Code tab), any model | yes, its own task list | nothing |
| Newer models (for example Sonnet 5.5) | **no**, left out since Claude Code 2.1.268 | set `CLAUDE_CODE_ENABLE_TODO_TOOLS=1` (Claude Code 2.1.233 or later), for example with [enable-todo-tools](https://github.com/muellerei/enable-todo-tools), or use a tool named `work_state_write` for the lists |

[enable-todo-tools](https://github.com/muellerei/enable-todo-tools) is a separate companion mod that sets that variable when a session starts, so the todo tools are on without touching your settings. Install it only if you want that: Claude then keeps lists, which costs extra turns. It does not need task-line, and task-line does not need it.

Details under [What it reads](#what-it-reads).

## Hide it

- `/task-line` hides the line and shows it again. The lists keep being filled while it is hidden.
- `×` at the end of a line hides that list until it changes again. The button is drawn where there is a click: in the desktop app and in a fullscreen terminal. A terminal band has none.

## Settings

Two settings, in the `/config` menu under task-line:

- `lingerSeconds`, listed as `Finished list stays (seconds)`: how long a finished list stays in the line, in seconds. `0` never shows a finished list.
- `joinSeconds`, listed as `New task joins (seconds)`: how long after a list finished a new task of the same name still joins it, in seconds. `0` never joins. A task joins only while the list is shown, so a shorter `lingerSeconds` shortens this too: after that time a new task starts a new list (`0/1`, not `3/4`).

A value outside the allowed range is set to the nearest allowed one. If `joinSeconds` is shorter than `lingerSeconds`, a change to a task of the finished list after the join time drops that list.

## Try it

Three things to say to Claude, each shows one state of the line:

1. "Make a todo list with three tasks for this change and start the first one." The line shows the task in progress, `0/3`, and the bar grows as tasks are finished.
2. "Run `npm test` in a folder that has no `package.json`, as the only command." The newest unfinished list turns red and names the check (`npm test failed`). A command that ends with `echo` or `|| true` exits with 0, and then only a failure that the output still shows counts.
3. "Ask me a question with the question tool." The line turns yellow with `needs you` above the dialog.

## Troubleshooting

- **No line.** Ask Claude to "make a todo list with three tasks": if it answers that it has no todo tool, there is nothing for the line to read (see [Requirements](#requirements)). If it does have the tool, the usual reason is that Claude keeps no list for the work at hand: the line shows only the list Claude writes, it moves only when Claude changes a task's status, and the lists and the red of a failed check ignore what a subagent does (its tasks can show later, see [What it reads](#what-it-reads)). A short question or a single step makes no list. Ask for one at the start, or tell Claude in your `CLAUDE.md` to keep a todo list for work with several steps. Mods need Claude Code 2.1.287 or later. Run `/reload-plugins`, then `claude plugin validate` on the plugin folder. A finished list goes away after the time `lingerSeconds` sets, a list you closed with `×` comes back with the next change to it, and `/task-line` may have hidden the line (it says `Task line hidden.` or `Task line shown.`).
- **No red after a failed command.** Only a check counts. Where another command follows it in the line, as in `npm test | tail`, the failure has to be reported by Claude Code or show in the output. A finished list is never red, and a command refused by you or by a hook is no failure.
- **Only one list above a question.** Claude Code refuses a larger tree around the dialog, so one list is shown there: the newest unfinished one, or the newest one when all are finished.
- **The bar wraps or looks cut.** Report the width of the window and whether it is the terminal or the desktop app.

## Support

Report problems and ideas as issues at https://github.com/muellerei/task-line/issues, or start a discussion at https://github.com/muellerei/task-line/discussions. Say which Claude Code version and surface (terminal, desktop app) you use, and what the line showed. If you would like to help, [CONTRIBUTING.md](CONTRIBUTING.md) is the place to start.

## What it reads

The lists are filled from tool calls Claude already makes, so they need no extra instruction in the prompt. The rows of background tasks come from tool calls as well, and from the host: its `agent.spawn` event when a subagent is continued, its `Stop` event and its notification that a task ended.

| Source | Use |
| --- | --- |
| `TodoWrite` | one list, replaced on each call |
| `TaskCreate`, `TaskUpdate` | one list, items added and changed |
| `TaskList` (the mod calls it itself) | the tasks Claude Code already keeps. Asked once in every session, at its start or else at the first `TaskCreate` or `TaskUpdate`, and again when a `TaskUpdate` names a task the line does not hold. Taken over: at the start when a task is open, for a `TaskCreate` when a task besides the new one is open, for a `TaskUpdate` when the list holds the changed task, and for one that deletes a task when a task is open |
| `work_state_write` (the to-do list tool of [claude-mem](https://github.com/thedotmack/claude-mem), which task-line is not affiliated with, or any MCP tool of that name) | one list per `list`, items from `fields.task` and `fields.status` |
| `update_plan` (the task list of the desktop app's Code tab) | one list, replaced by `items`, moved on by `advance`, `done` and `start`; the turn's `wrap_up` finishes it |
| `Bash`, `Agent`, `Monitor` | a row when the call starts a background task: the `description` of the input, and from the result the id of the task and whether it ends with the answer of its caller. For `Bash` the `command`, only to compare the two |
| the host's `agent.spawn` event | a row when a subagent is continued in the background (`resume`): its `description` and id. Not for a new subagent, a teammate or a workflow agent |
| the host's notification on its message queue | the row of a task goes when it ends: the id and the status, and without a status whether a monitor expired or was stopped |
| `TaskStop` | the row of the stopped task goes: `task_id` from the result |
| `Stop` (the host's event when an answer ends) | replaces the rows of background tasks: the `id`, the `type` and the `description` of each entry of `background_tasks` (and its `command`, only to compare the two), the first two shown and the rest counted |

A kind the mod does not know is shown as the host sent it, cut at 12 characters. A description is cut at 200 characters like a task name. Scheduled wake-ups and cron jobs do not count: they wait, they do not run. A row that a call started says `monitor` for a task of the `Monitor` tool. The `Stop` of the host names it `monitor` with Claude Code 2.1.358 and `shell` with 2.1.327, so the kind in the row can change when the answer ends. What kind a monitor of an MCP server, such as the live updates of a published page, comes as was not checked.

Calls that were refused and calls that failed are ignored. Calls from subagents are ignored for the lists and the red of a failed check; for the rows of background tasks they count, when a task starts and when it is stopped. Subagents use the same task list as Claude (measured with Claude Code 2.1.358), so a task of theirs shows once the line takes over the host's list: after `--resume` or `/resume`, or when Claude itself changes a task the line does not hold. Of `work_state_write` the mod sees only the inputs of Claude's calls and whether a call was refused or failed, never what the tool stores or returns.

Claude Code leaves its task tools out on newer models because they keep track of multi-step work without a written checklist (Claude Code's documentation, [Task tool availability](https://code.claude.com/docs/en/tools-reference#task-tool-availability)). With `CLAUDE_CODE_ENABLE_TODO_TOOLS=1` Claude keeps the list with `TaskCreate` and `TaskUpdate`, and `TodoWrite` only with `CLAUDE_CODE_ENABLE_TASKS=0`. A `work_state_write` tool can come with instructions that make Claude keep its lists there instead of with the built-in tools, and the line reads those lists too.

**Where the data comes from.** The tasks are the todo list Claude Code itself keeps for the work (its own todo tools, the task list of the desktop app, or a `work_state_write` to-do list tool), and the mod reads them as Claude writes them. The count and the percent are finished tasks over all tasks of that list, so the bar is only as good as Claude's list: it is no estimate of time or effort. A red line comes from a test or build command Claude ran that exited with an error code or, where that code can hide a failure, from what Claude Code reports and what the output says (which commands count is under [Failing checks](#failing-checks)), a yellow one from a question Claude asked you. The mod runs no commands and reads no files itself. The one tool it calls is `TaskList` (see [Privacy](#privacy)).

## Failing checks

A failing test or build command turns the newest unfinished list red (a finished list is never red) and names the check (`npm test failed`). These count:

| Program | Counts with |
| --- | --- |
| `npm`, `pnpm`, `yarn`, `bun` | `test`, `build`, `lint`, `typecheck` or `check` |
| `just`, `task` | `test`, `build`, `check` or `lint` |
| `deno` | `test`, `check` or `lint` |
| `make`, `gradle`, `gradlew` | the target `test`, `build` or `check` among the options (`make -C build test`), or no target at all (`make -j 4`); `make deploy`, `make -C build install` and `./gradlew bootRun` are no checks |
| `pytest`, `jest`, `vitest`, `mocha`, `tsc`, `eslint`, `ruff`, `mypy`, `pyright`, `rspec`, `phpunit`, `staticcheck`, `claude plugin test`/`validate` | any call |
| `python`, `python3` | `-m pytest`, `-m unittest`, `-m mypy` or `-m ruff` |
| `node` | `--test` |
| `prettier` | `--check` or `-c` |
| `biome` | `check`, `ci` or `lint` |
| `playwright` | `test` |
| `swift` | `test` or `build` |
| `cargo` | `test`, `build`, `check` or `clippy` |
| `go` | `test`, `build` or `vet` |
| `mvn`, `mvnw` | the goal `test`, `package` or `verify`, also after other goals (`mvn clean verify`); `mvn clean` is no check |
| `dotnet` | `test` or `build` |

- A check has to be the command that starts, read as a shell reads a line: `cd app && npm test` counts, `echo "run cargo test"` does not. The body of a shell function counts where the function is called, or where it is defined when the line shows no call. How the line is read is in [How a command is read](docs/failing-checks.md).
- Options between the program and its subcommand are skipped (`npm --prefix app test` counts), and so is what comes before the program (`sudo`, `uv run`, `FOO=1`). A redirection such as `2>&1` or `> log` is no part of the command.
- A tool that a package manager starts counts under its own name: `pnpm exec vitest`, `yarn eslint`, `bunx tsc`, `npx --no-install playwright test` and `go tool staticcheck`.
- Any other failing command (a `grep` with no match for one) never counts, and neither does a command run by a subagent.
- A command that you interrupted, that ran into its timeout or that was started in the background does not count either, and neither turns the line red nor clears it.
- A line that runs several checks (`npm run build && npm test`) fails as `check failed`: the line cannot tell which of them failed.
- A check that is not the only one or not the last command (`npm test | tail -5`) can fail behind an exit code of 0. Then the red comes from what Claude Code reports and what the output says. What is not recognised, and when nothing is decided, is in [How a command is read](docs/failing-checks.md#when-the-exit-code-is-0-and-a-check-failed).
- The line does not understand a `#` comment and reads a `<<` inside quotes as a here document, which only changes what it shows. Examples in [How a command is read](docs/failing-checks.md).
- The line goes back when the same check passes again (other arguments are fine), when a line that passed ran all the checks of the failure, or when the list changes: a task moves on, a task is added or one is removed.
- A question to you (yellow) wins over a failed check. Both go to the newest unfinished list, also when a newer list is finished.

## Behavior and limits

- The lists belong to the session: `/clear` starts with none, a reload of the mod keeps them.
- A session resumed with `--resume` shows the task list of `TaskCreate` and `TaskUpdate` at its start, as Claude Code counts it. After `/resume` inside a session the line comes back with the first change Claude makes to a task. Finished lists are not brought back, and after `/branch` or `--fork-session` the host's list is empty. A `work_state_write` list stays empty until Claude writes a task of it, since other sessions change those lists and a kept copy would be wrong. While the mod waits for the host's list, other changes to the task list wait with it, for 2 seconds at most; a later answer is not used.
- At most two lists are drawn in the band: the newest unfinished ones, and the newest finished ones where places are left. So with two unfinished lists a third one that finishes is not seen. At most two background rows come in addition. A list that is not drawn is kept. Above a question dialog in the terminal only one row is drawn: the newest unfinished list (the newest list when all are finished), or one background row (the first task, with `+N` for the others) when there is no list. The desktop app keeps the band below its dialog.
- The end of a background task is read from a text of the host that is not documented. If it does not come, or comes in another form, the row stays until the answer ends, also the row of a short task that would otherwise never have been seen. On Claude Code 2.1.287 it does not come.
- A shell or a monitor that a subagent in the foreground starts has no row, since it ends with that subagent. Versions without a mark for this on a monitor (measured: 2.1.314 and 2.1.327) show a row for the monitor until the answer ends.
- A subagent that waits for its own background work has no row, its shell has one. When it goes on, it shows again with the end of the next answer. A subagent that ends while a subagent of its own still runs can stay until the answer ends.
- A subagent that is stopped takes the rows of its shells and monitors with it. A subagent it had started in the background keeps its row until its own end or the end of the answer.
- After `/clear` new tasks show at once, older ones that kept running with the end of the first answer. After an update of the mod in a running session the rows are empty until the next start or the end of an answer.
- The desktop app already lists background tasks in its own side panel, so the rows repeat it there. The rows were checked by hand in the desktop app.
- A narrow band keeps its shape: the label gives way first, then the note (`npm test failed`, `needs you`) is left out, the glyph and the color still say it. The bar keeps its minimum length (see [Limits](#limits)).
- `/task-line` also works while Claude is busy.
- A mod that draws in the band above the prompt without calling `next(e)` and this one hide each other's output. More in [Where and how the line draws](docs/behavior.md).
- A plan approval (`ExitPlanMode`) has no render component of its own, so the line is not drawn there. The yellow state is set while the plan waits, but only the question dialog shows it.
- Colors are theme colors (`success`, `warning`, `error`, `claude`, `inactive`), so they follow your theme. In some themes `success` is not green.

## Privacy

A test fails when a hook on another event, or on another door of the session, is added.

- The mod sees the `Bash` commands Claude runs and the task names of the lists. It keeps the lists, the name of a failed check and the running background tasks in the mod's session state, nothing else of a command.
- It receives the whole input of the host's `Stop` event, which includes Claude's last message and the path of the transcript. It reads only whether `background_tasks` is a list and, of each entry, the `id`, the `type`, the `description` and the `command`. The `command` is only compared with the `description`, never kept or shown: when the two are equal, the description counts as missing. The last message and the rest of the input are not read and not kept. Of every running task it keeps the id, the description and the kind, and the id of the subagent that started it.
- It reads and writes no files and makes no network calls itself. It does not read Claude's memory, the chat history, summaries or your files. The texts of the message queue described below are handed to it as they arrive.
- It sees the inputs of tool calls Claude makes, and of a result only what it needs:
  - of a `Bash` result the error flag, whether the text starts with `Exit code` and a number (and is not an interrupt or a timeout), the field `hiddenRunFailure`, the id of a background task it started and whether that task ends with the answer of its caller (`backgroundEndsWithFinalResponse`)
  - of an `Agent` result the status and the id of the subagent
  - of a `Monitor` result the id of the task and whether it ends with the answer of its caller (`endsWithFinalResponse`)
  - of a `TaskStop` result the `task_id`, not the `command` in it
  - of a `TaskCreate` result the id of the new task
  - of a `TaskUpdate` result whether it succeeded
  - of the `TaskList` result the id, the subject and the status of each task. The mod makes this call itself, with no input, in every session
  - of every result whether the call was refused or failed
- Where a command is a check and another command can hide its exit code, the mod reads the output of the call, looks for the last line that tells a result, and keeps nothing of it. The output of other commands is not read.
- Of the input of `Bash`, `Agent` and `Monitor` it reads the `description` for the row, and of `Bash` the `command`. The `prompt` of `Agent` and the `command` of `Monitor` come with the call and are not read or kept for the rows.
- It hooks the tool calls Claude makes, the start of a subagent (`agent.spawn`), the end of an answer (`Stop`), the start of a session, the command `/task-line` (whose arguments it does not read), the drawing of the line, and one door of the session: the message queue. It hooks no event of your prompt.
- The `agent.spawn` event carries the prompt Claude gives a subagent. The mod reads `resume`, `description`, `background` and whether it is a teammate or a workflow agent, and not the prompt.
- The message queue carries the notifications about ended tasks and also other texts: a prompt you type while Claude is answering arrives there, and in a headless run (`claude -p`) the prompt itself does (both measured with Claude Code 2.1.358), as does the report of a subagent. The mod checks how each text begins. Only of a task notification it reads on: the id and the status, and without a status whether the output of a monitor begins with the host's words for an expired or stopped one. Nothing of these texts is kept, and nothing follows from them except that rows go. A text you type that looks exactly like a notification and names a running task takes its row away until the answer ends.
- Of a question to you it knows only that one is open, not your answer.

## Details

### Limits

| What | Value | Constant | Pinned by |
| --- | --- | --- | --- |
| Bar width | about 40% of the width, at least 10 and at most 60 characters, and it gives way when the row would not fit | `BAR_SHARE`, `BAR_MIN`, `BAR_MAX` (`layout.ts`) | `units.test.ts`, the `layout` tests |
| Label slot | as long as the longest label, at least 8 and at most 35% of the width, down to 4 when the row is narrow | `LABEL_MIN`, `LABEL_SHARE`, `LABEL_FLOOR` (`layout.ts`) | `units.test.ts`, the `layout` tests |
| Task subject, and the description of a background task | cut at 200 characters | `SUBJECT_MAX` (`cells.ts`) | `units.test.ts`, the `plain` test and the `itemsOf` cut test |
| List name | cut at 60 characters | `LIST_MAX` (`cells.ts`) | `boundaries.test.tsx`, the `work_state_write` name test |
| Tasks in a list | 500 | `MAX_TASKS` (`lists.ts`) | `units.test.ts` and `boundaries.test.tsx`, the `put` tests |
| Wait for `TaskList` | 2 seconds, then the line goes on without the answer | `TASK_LIST_MS` (`register.tsx`) | `register.test.tsx`, the test for a `TaskList` that does not answer |
| Lists kept | the 20 newest, and the 20 latest closes | `MAX_KEPT_LISTS` (`lists.ts`) | `units.test.ts` and `boundaries.test.tsx`, the `put` tests; `register.test.tsx`, the two tests of the closes |
| Kind of a background task | cut at 12 characters | `TYPE_MAX` (`cells.ts`) | `units.test.ts`, the `itemsOf` cut test |
| Background tasks shown | 2, the rest as `+N` | `SHOWN_MAX` (`background.ts`) | `register.test.tsx`, the tests for three and four tasks |
| Description of a background task in a narrow band | dropped whole under 4 cells, never shown as an ellipsis alone; the kind is cut only when it does not fit even alone, to one cell at least; `+N` is never cut | `LABEL_MIN` (`background.ts`) | `boundaries.test.tsx`, the tests for the room of the description; `units.test.ts`, the `labelIn` and `rowShapeOf` tests |
| Width of the row of background tasks above a question dialog | 40 cells with the glyph, because the host counts the tree there at 40 columns | `DIALOG_COLUMNS` (`register.tsx`) | `dialog.test.tsx`, the tests for the 40 columns |
| Shell functions in a command line | at most 1,000 commands, calls 100 deep and 100,000 steps; beyond that the line is read as it is written | `MAX_COMMANDS`, `MAX_DEPTH`, `MAX_STEPS` (`flow.ts`) | `units.test.ts`, the three `checksOf` tests of functions that `leave the line as it is written` |
| Lists drawn in the band | 2, unfinished ones first | `MAX_LISTS` (`register.tsx`), `pickShown` (`lists.ts`) | `boundaries.test.tsx`, the test for two lists, and `register.test.tsx`, the tests for open and finished lists; the background rows come on top of the two |
| Settings `lingerSeconds` and `joinSeconds` | 0 to 120 seconds, a value outside is set to the nearest | `SETTING_MAX_SECONDS` (`config.ts`) | `units.test.ts`, the `settingToMs` test |

Wide characters such as CJK or emoji count as two cells. Neither the bar nor the percent shows a finished list before the list is finished (199 of 200 is 99%), and both show something as soon as one task is done.

### Names and subjects

Names and subjects are made safe to draw. Escape sequences and invisible characters (bidi controls, zero width spaces, the private-use planes) are removed, and other control characters and line breaks become spaces.

### Lists of `work_state_write`

A `work_state_write` list stays as long as its name is in use: when Claude closes it (a write with the status `done` and no task) the line lets it go, and the next task of that name starts a new list. A finished list that has faded (no longer shown after the time `lingerSeconds` sets, or hidden with `×`) is over as well: a task that comes to its name then starts a new list. A task that comes while the finished list is still shown, and not later than `joinSeconds` after it finished, joins it, so that adding one task, finishing it and adding the next keeps the progress. Without both rules a name used again and again would grow into one list of everything it ever held.

Calls of one turn can answer in another order than Claude issued them (a close can answer before a write issued ahead of it). The line counts them in the order they were issued: a write to a task is let go when a call issued later already wrote that task, a write is let go when a call issued later already closed its list, and a close takes away only the tasks written before it, not a task a later call added. The line remembers the 20 latest closes for this, and a reload of the mod makes it forget them. A write that answers only after its list has faded starts a new list, as it did before. It takes the order of the calls from the order in which the host starts them.

## Develop

The commands to build and check a change, and the reason for each, are in [CONTRIBUTING.md](CONTRIBUTING.md#build-and-check).

The tests mount the band on the terminal and the desktop surface. `units.test.ts` tests the pure functions with their limits, `boundaries.test.tsx` the line at its limits (the ends of the bar and the percent, the room of a background row, the time a finished list stays to the millisecond, odd statuses and names, concurrent questions, failed checks), `register.test.tsx` the rest: the list sources, the question state, the table of recognized commands, the `×` button, `/task-line` and the rows of background tasks, from their start to their end. `dialog.test.tsx` mounts the question dialog and checks that only one row stands above it, at most 40 cells wide. How the dialog looks is checked in a session.

## License

MIT, see [LICENSE](LICENSE).
