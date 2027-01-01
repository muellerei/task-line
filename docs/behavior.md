# Where and how the line draws

The [README](../README.md#behavior-and-limits) lists what a user sees. This page holds the mechanics behind it.

## The band above the prompt

The line sits in the band above the prompt. It calls `next(e)` first, so every other mod that draws there keeps its output and the line sits below it.

Another mod that draws in that band without calling `next(e)` hides the other mods' output, this one included, and the other way round. The documentation names the tiers of the chain (managed mods, installed mods, then built-in ones), not the order of two installed mods that do not depend on each other. Mods that call `next(e)` (like this one) coexist.

## The rows of background tasks

Background work keeps running after the answer that started it: a shell command started with `run_in_background` or moved there, a subagent, a monitor. In the terminal Claude Code shows it only as a count in its footer and in `/tasks`, so the rows exist to keep each such task in view, by what Claude called it.

Under the lists, or alone, the band can show up to two more rows, one per running background task: `↻`, what Claude called the task, its kind, and on the second row `+N` when more tasks run than are shown. The mod keeps every running task with its id and draws the first two of its list. A start is added at the end when its call is answered, so a command that goes to the background later stands behind a task started after it. After a `Stop` the order is the host's: it sent the tasks in the order they started (measured once, with four tasks), but its types promise no order. A task that comes without a description shows its kind in its place. When Claude gives none, the host puts the command there, so a description equal to the command counts as missing. The command is read only for this comparison and never kept. A command that Claude itself writes into a description, in other words or in part, is not recognized and shows.

Start and end both come from the host, with the same id:

- **Start.** The result of a `Bash`, `Agent` or `Monitor` call names the task it started, so a command that went to the background by itself counts too. Calls from subagents count, since their tasks can outlive the call. A task that ends with the final answer of its caller (`backgroundEndsWithFinalResponse`, `endsWithFinalResponse`) gets no row: the host kills it then, reports nothing and leaves it out of the `Stop`.
- **Continued subagent.** A subagent that Claude continues with `SendMessage` has no call that answers with its id. The host raises `agent.spawn` with `resume.agentId`, the same id as at the first start, and its `description`, and answers at once (measured with Claude Code 2.1.358, headless). Its end comes on the queue under that id. A message to a subagent that still runs raises no event, and its row is already there. A host that does not send `resume` shows the subagent with the end of the answer, as before.
- **End.** The host puts a notification on its message queue, the mod hooks `session.append` for that door only (`queue`). Measured with Claude Code 2.1.358: it came at once, while the event that draws the notification in the transcript (`ui.render` on `UserMessage`) waited for the running tool, up to 51 seconds. Any status ends the task. A monitor that expires or is stopped sends no status, its event text says so. A shell or a monitor that Claude stops with `TaskStop` sends nothing at all (measured), so the mod reads `task_id` from that result.
- **Stop.** The `Stop` of the host carries the list of what runs in the background and replaces the rows. Whatever the mod got wrong lasts at most until then.

A subagent that is killed or stopped takes its shells and monitors along: the host ends them and sends nothing for them (measured with 2.1.358), so the mod removes what that subagent started. This is the one end the mod concludes itself; where the host is silent otherwise, the `Stop` clears up. It notes the starter of each task and keeps it across a `Stop`, since the host does not name it. After any other end of the subagent they stay. A subagent that waits for its own background work reports `completed` and is not in the next `Stop`: its row goes, the rows of its shells stay, and when it goes on it shows again with the next `Stop`.

These ends are not reported or not recognized, and the row stays until the `Stop`: a subagent that ends while a subagent of its own still runs (seen once, with Claude Code 2.1.358), a monitor in a foreground subagent before the host marked it (measured: 2.1.314 and 2.1.327 carry no mark), and every end on Claude Code 2.1.287, which puts nothing on the queue. The form of the notification is not documented. If a host changes it, rows stay until the `Stop`, also the rows of short tasks. A monitor whose own output starts with the words of an expiry loses its row until the `Stop`.

Esc stops the answer and the command in the foreground, not the background tasks (measured with 2.1.358 for a shell, a subagent and a monitor), and it raises no `Stop`. Their rows are there from the start, so they stay. A task you end with `/tasks` goes at once when the host reports it. A task of the `Monitor` tool is `monitor` in the row that its start adds; the `Stop` names it `monitor` with 2.1.358 and `shell` with 2.1.327. A monitor of an MCP server was not checked. After `/clear` new tasks show at once, older ones that kept running with the first `Stop`. The hook for `SubagentStop` is not used: it fires during the answer, but only for subagents, its list still names the subagent that just ended as running, and it also fires for the host's own helper agents.

The hooks on the tools and on the queue pass on what the hooks beneath them answer, and so does the `Stop` hook. If writing the rows fails, the old rows stay.

How a row is laid out: the glyph, the description, the kind and `+N` are separate texts in one row. The band does the sum itself instead of leaving the cut to the host, because the host's `truncate` has no lower limit. The room of a row is the width of the band less its padding of two. The description gets what is left after the glyph, the kind, `+N` and the gaps between them. When that is under 4 cells the description goes whole, since an ellipsis alone says nothing. When even the kind and `+N` do not fit, the kind is cut to the rest, one cell at least, and `+N` stays whole. Below about 6 columns the host cuts the row; the list rows have the same limit.

## Above the question dialog

In the terminal the line is drawn above the question dialog (`AskUserQuestion`). A question replaces the prompt area there, so the band is not drawn then. The desktop app keeps the band below its dialog, so nothing is added above it.

Only one row is shown above the dialog: Claude Code refuses a tree with more than 12 rows around the dialog (its debug log says so), and two lists are over that. The row is the newest unfinished list, the one that waits for your answer, or the newest list when all are finished. Without a list it is one row of background tasks: the first task with its kind, and `+N` for all others, at most 40 cells wide, because the host counts the tree at 40 columns there. The description gives way, with the same lower limit of 4 cells. A list and the background rows are never drawn together above the dialog.

## Terminal and desktop app

The desktop app draws the bar as two filled areas, the terminal as characters.
