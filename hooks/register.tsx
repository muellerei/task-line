import { atom, read, update } from 'claude-code'
import type { EngineInterface as Engine, Register } from 'claude-code'

import type { Item, RunningTask, Task, TaskList } from '../types'
import { SHOWN_MAX, endOf, itemsOf, labelIn, labelOf, rowShapeOf, withStarters, withTask, withoutTask } from './background'
import { LIST_MAX, plain, fit, width } from './cells'
import { timingOf } from './config'
import { BUILTIN, closeTasks, hasOpen, issue, pickShown, put, statusOf, tasksOf, withStatus, writeTask } from './lists'
import type { Timing } from './lists'
import { DEFAULT_COLUMNS, PERCENT_WIDTH, layout, progressOf, rowOf } from './layout'
import type { Row } from './layout'
import { verdictOf } from './output'
import { checksOf, failureKey, hasPassed, ranAndFailed } from './shell'

const lists = atom({ plugin: 'task-line', key: 'lists' } as const, [] as TaskList[])
// How many questions or plans wait for the person's answer right now.
const questions = atom({ plugin: 'task-line', key: 'questions' } as const, 0)
// Switched off with /task-line: no line is drawn, the lists keep being filled.
const isOff = atom({ plugin: 'task-line', key: 'isOff' } as const, false)
// The check (`npm test`, `pytest`, ...) whose last run failed, until it passes or the statuses of a list change (a task moves on, is added or removed).
const failure = atom({ plugin: 'task-line', key: 'failure' } as const, null as string | null)
// What runs in the background, in the order it started. Every stop replaces it with the list of the host.
const background = atom({ plugin: 'task-line', key: 'running' } as const, [] as RunningTask[])

// Whether the host was asked for its task list in this session.
const isAsked = atom({ plugin: 'task-line', key: 'isAsked' } as const, false)

// The tool of claude-mem's to-do list, whatever the plugin is called in the person's setup: told by how its name ends.
const WORK_STATE = /^mcp__.+__work_state_write$/
// The task list of the desktop app and the wrap-up that ends its turn. The engine's types name only the tools of the terminal.
const PLAN = /^mcp__ccd_turn__update_plan$/
const WRAP_UP = /^mcp__ccd_turn__wrap_up$/
const NBSP = '\u00a0'
// The theme color of the bar's empty part: a quiet area.
const TRACK_COLOR = 'userMessageBackground'
const MAX_LISTS = 2
// Around the question dialog the host counts the tree at 40 columns.
const DIALOG_COLUMNS = 40
const BACKGROUND_GLYPH = '↻'
// In the dialog spaces do the aligning: the glyph with one space on each side.
const DIALOG_GLYPH = ` ${BACKGROUND_GLYPH} `

type Elements = Pick<ReturnType<Engine['ui']['resolve']>, 'Box' | 'Text'>

// The row of one background task in the band: the glyph, what Claude called the task, the kind, and for the last row `+N` when more run.
// Each in a text of its own. The description gives way to the room (`rowShapeOf`, since `truncate` knows no lower limit and the test kit
// measures no width), and `truncate` stays as a safeguard; the kind and `+N` keep their width. Without a description the kind stands in
// its place, in the normal color.
function backgroundRow({ Box, Text }: Elements, item: Item, index: number, more: number, columns: number) {
  const row = rowShapeOf(item, more, columns)
  return (
    <Box key={`background:${index}`} flexDirection="row" gap={1}>
      <Text color="inactive">{BACKGROUND_GLYPH}</Text>
      {row.label !== null && <Text wrap="truncate">{row.label}</Text>}
      {row.kindInPlace ? (
        <Text wrap="truncate">{row.type}</Text>
      ) : (
        <Box flexShrink={0}>
          <Text dimColor>{row.type}</Text>
        </Box>
      )}
      {more > 0 && (
        <Box flexShrink={0}>
          <Text dimColor>{`+${more}`}</Text>
        </Box>
      )}
    </Box>
  )
}

// The rows of the background tasks: one for each of the first tasks, `+N` on the last one when more run than are shown.
const backgroundRows = (elements: Elements, tasks: RunningTask[], columns: number) => {
  const shown = tasks.slice(0, SHOWN_MAX)
  return shown.map((item, i) => backgroundRow(elements, item, i, i === shown.length - 1 ? tasks.length - shown.length : 0, columns))
}

// A call a hook or the person refused, or the tool failed, did nothing.
const isRefusedOrFailed = (r: { deny?: unknown; isError?: boolean }) => r.deny !== undefined || r.isError === true
// Only the main conversation counts, and only a call the tool accepted.
const counts = (e: { agentId?: string }, r: { deny?: unknown; isError?: boolean }) => e.agentId === undefined && !isRefusedOrFailed(r)

// A note for the debug log. A log that fails must not fail the work it reports on, so the failure of the log itself is let go.
function debugLog($: Engine, text: string) {
  try {
    $.ui.log(`task-line: ${text}`, { to: 'debug' })
  } catch {
    // nothing left to tell
  }
}

// The line is a display: whatever goes wrong in its own work is logged and never reaches the tool call it watches.
async function safely<T>($: Engine, what: string, work: () => Promise<T>): Promise<T | null> {
  try {
    return await work()
  } catch (error) {
    debugLog($, `${what} failed: ${String(error)}`)
    return null
  }
}

// Adds the row of a task a call just started. `id` is what the result names it by, if it did: without one, or for a call that was refused or
// failed, nothing started. `command` is given for `Bash` only (see `labelOf`).
async function noteStart($: Engine, e: CallInput, r: { deny?: unknown; isError?: boolean }, type: string, id: unknown, command?: unknown) {
  if (isRefusedOrFailed(r) || typeof id !== 'string' || !id) return
  await safely($, type, () => update($, background, all => withTask(all, { id, type, label: labelOf(e.description, command), startedBy: e.agentId ?? null })))
}

// One wait per list and stamp, however often the line is drawn meanwhile.
const scheduled = new Set<string>()

// Hides the list after the wait, unless it was touched again meanwhile (a new stamp, or none).
function hideLater($: Engine, name: string, stamp: number, ms: number) {
  const key = `${name}@${stamp}`
  if (scheduled.has(key)) return
  // The key is set before the timer is asked for, since a timer may run at once, and given back when no timer came: a key that stays
  // without a timer would keep the list from ever being hidden.
  scheduled.add(key)
  try {
    $.clock.after(ms, () => {
      scheduled.delete(key)
      void safely($, 'hide', () => update($, lists, all => all.map(l => (l.name === name && l.doneAt === stamp ? { ...l, isHidden: true } : l))))
    })
  } catch (error) {
    scheduled.delete(key)
    debugLog($, `hide failed: ${String(error)}`)
  }
}

// Applies the change, and once every task is done hides the list after a short while.
// A change that answers `null` is let go: the list stays as it is, its timer and its failure are not touched.
async function write($: Engine, name: string, timing: Timing, change: (tasks: Task[]) => Task[] | null) {
  const statuses = (list?: TaskList) => list?.tasks.map(t => t.status).join(',') ?? ''
  const now = await $.clock.now()
  const before = statuses((await read($, lists)).find(l => l.name === name))
  let isTouched = true
  await update($, lists, all => {
    const next = put(all, name, change, timing, now)
    isTouched = next !== all
    return next
  })
  if (!isTouched) return
  const list = (await read($, lists)).find(l => l.name === name)
  // A task moved on: the failure belonged to the step before.
  if (statuses(list) !== before) await update($, failure, () => null)
  if (list && list.doneAt !== null) hideLater($, name, list.doneAt, timing.lingerMs)
}

// The task list the host keeps, which a resumed session starts with (measured: Claude Code 2.1.358). The line asks for it once a
// session: at the start, or else at the first change Claude makes to a task, as after `/resume`, which raises no `session.start`. It
// asks again when a change names a task it does not hold.

// How long a TaskList call may take. Measured at the start of a resumed session: about 3 ms. A hook of another mod or of the settings
// can hold the call, and the host sets no limit on a tool call that a hook makes: without one, the task call of Claude that asks would
// wait as long, and every change to the list after it. A later answer is dropped, since changes have passed it by then.
const TASK_LIST_MS = 2_000

// What the host lists, or null when it does not answer in time. A host without the task tools rejects the call.
async function listTasks($: Engine): Promise<Task[] | null> {
  let timer: ReturnType<Engine['clock']['after']> | undefined
  const late = new Promise<null>(resolve => {
    timer = $.clock.after(TASK_LIST_MS, () => resolve(null))
  })
  try {
    // A rejection that comes after the timeout is handled by the race as well.
    return await Promise.race([late, $.tool.call({ tool: 'TaskList' }).then(r => tasksOf((r as ListResult).result?.tasks))])
  } finally {
    timer?.cancel()
  }
}

// The takeover that runs, or the last one that ran. Every change to the built-in list waits for it: a change written while the host
// is asked would be overwritten by an answer that does not have it yet.
let takeover: Promise<unknown> = Promise.resolve()

// Takes the list of the host over into the line, one at a time: when `isWanted` says so, and `isWorth` finds something in the answer.
// Answers whether it did.
function takeOver($: Engine, timing: Timing, isWanted: () => Promise<boolean>, isWorth: (listed: Task[]) => boolean): Promise<boolean> {
  const turn = takeover.then(async () => {
    const isTaken = await safely($, 'TaskList', async () => {
      if (!(await isWanted())) return false
      await update($, isAsked, () => true)
      const listed = await listTasks($)
      if (listed === null || !isWorth(listed)) return false
      await write($, BUILTIN, timing, () => listed)
      return true
    })
    return isTaken === true
  })
  takeover = turn
  return turn
}

const isFirstAsk = async ($: Engine) => !(await read($, isAsked))

// Every change to a list but the takeover itself.
async function touch($: Engine, name: string, timing: Timing, change: (tasks: Task[]) => Task[] | null) {
  if (name === BUILTIN) await takeover
  await write($, name, timing, change)
}

// Whether the line holds the task `id` of the built-in todo tools.
const holds = async ($: Engine, id: string) => (await read($, lists)).some(l => l.name === BUILTIN && l.tasks.some(t => t.id === id))

// What the mod reads of inputs and results the engine's own types do not name (tools of other plugins, the viewport of a dialog).
type WorkStateInput = { list?: unknown; fields?: Record<string, unknown> }
type PlanInput = { items?: unknown; advance?: unknown; done?: unknown; start?: unknown }
type CreatedResult = { result?: { task?: { id?: unknown } } }
type ListResult = { result?: { tasks?: unknown } }
type UpdatedResult = { result?: { success?: unknown } }
type CallInput = { agentId?: string; description?: unknown }
// A task that ends with the final answer of its caller (`...EndsWithFinalResponse`) gets no row: the host kills it then, says nothing and
// leaves it out of the next stop.
type BashResult = { result?: { backgroundTaskId?: unknown; backgroundEndsWithFinalResponse?: unknown; hiddenRunFailure?: unknown } }
type TaskStopResult = { result?: { task_id?: unknown } }
type AgentResult = { result?: { status?: unknown; agentId?: unknown } }
type MonitorResult = { result?: { taskId?: unknown; endsWithFinalResponse?: unknown } }
type RenderInput = Parameters<Engine['ui']['resolve']>[0] & { surface: string; viewport?: { columns?: number; isFullscreen?: boolean } }

// The rows of the line, or null when there is nothing to show.
async function lineOf($: Engine, e: RenderInput, columns: number, timing: Timing, isPlain = false) {
  if (await read($, isOff)) return null
  // A finished list is judged by its age, not by a timer alone: a reload of this module drops timers, the state stays.
  const now = await $.clock.now()
  const age = (l: TaskList) => (typeof l.doneAt === 'number' && Number.isFinite(l.doneAt) ? now - l.doneAt : 0)
  // Above the question dialog only one list is drawn. With two rows Claude Code refuses the tree and draws no line at all (its
  // debug log: "more than 12 rows around the dialog"); one row passes. Found by hand, the limit is not documented.
  const live = (await read($, lists)).filter(l => !l.isHidden && l.tasks.length > 0 && (l.doneAt === null || age(l) < timing.lingerMs))
  const { shown, current } = pickShown(live, isPlain ? 1 : MAX_LISTS)
  const running = await read($, background)
  if (shown.length === 0 && running.length === 0) return null
  // A render may not write state: the hide runs just after, once the wait is over.
  for (const l of shown) if (l.doneAt !== null && Number.isFinite(l.doneAt)) hideLater($, l.name, l.doneAt, timing.lingerMs - age(l))

  // The running background tasks: rows of their own, with or without a list. Above the dialog one row takes the place of the list row,
  // never joins it: with two rows Claude Code refuses the tree.
  if (shown.length === 0) {
    const elements = $.ui.resolve(e)
    const { Box, Text } = elements
    const [first] = running
    if (isPlain && first) {
      const more = running.length - 1
      const rest = more > 0 ? ` +${more}` : ''
      // The room of the description: the 40 columns less the glyph, the kind and `+N`. The description gives way.
      const room = DIALOG_COLUMNS - width(DIALOG_GLYPH) - width(` ${first.type}`) - width(rest)
      const label = first.label === null ? null : labelIn(first.label, room)
      return (
        <Box flexDirection="row">
          <Text color="inactive">{DIALOG_GLYPH}</Text>
          {first.label === null && <Text>{first.type}</Text>}
          {label !== null && <Text>{label}</Text>}
          {label !== null && <Text dimColor>{` ${first.type}`}</Text>}
          {first.label !== null && label === null && <Text dimColor>{first.type}</Text>}
          {rest && <Text dimColor>{rest}</Text>}
        </Box>
      )
    }
    return (
      <Box flexDirection="column" paddingX={1}>
        {backgroundRows(elements, running, columns)}
      </Box>
    )
  }

  const asking = (await read($, questions)) > 0
  const failed = await read($, failure)
  // Only one list is the one Claude is working on.
  const rows = shown.map(l => rowOf(l, asking && l === current, l === current ? failed : null))
  // A button needs a click: the desktop app and a fullscreen terminal have one, a terminal band does not.
  const canClick = e.surface !== 'terminal' || e.viewport?.isFullscreen === true
  const { label: labelWidth, bar: barWidth, showNote } = layout(rows, columns, canClick && !isPlain)
  const visible = showNote ? rows : rows.map(r => ({ ...r, note: null }))
  const { Box, Button, Text } = $.ui.resolve(e)
  const dismiss = (name: string) => () => safely($, 'dismiss', () => update($, lists, all => all.map(l => (l.name === name ? { ...l, isHidden: true } : l))))

  // The bar. A terminal draws characters. The desktop app draws a box-drawing character wider than a cell, so a bar of them wrapped into
  // a second line there (found by hand; `overflow` and `height` do not clip it): it draws two boxes with a width in cells and a background.
  const isDesktop = e.surface === 'desktop'
  const barOf = (r: Row, filled: number) =>
    !isDesktop ? (
      <Box key="bar">
        <Text color={r.color}>{'━'.repeat(filled)}</Text>
        <Text dimColor>{'─'.repeat(barWidth - filled)}</Text>
      </Box>
    ) : (
      <Box key="bar" width={barWidth} flexShrink={0}>
        <Box width={filled} flexShrink={0} backgroundColor={r.color}>
          <Text>{NBSP.repeat(filled)}</Text>
        </Box>
        <Box width={barWidth - filled} flexShrink={0} backgroundColor={TRACK_COLOR}>
          <Text>{NBSP.repeat(barWidth - filled)}</Text>
        </Box>
      </Box>
    )

  // Around the question dialog the engine refuses layout props such as width: spaces do the aligning there.
  if (isPlain) {
    return (
      <Box flexDirection="column">
        {visible.map(r => {
          const { filled, percent } = progressOf(r.done, r.total, barWidth)
          return (
            <Box key={`row:${r.name}`} flexDirection="row">
              <Text color={r.color}>{` ${r.glyph} `}</Text>
              <Text>{`${fit(r.label, labelWidth)} `}</Text>
              {barOf(r, filled)}
              <Text>{` ${r.done}/${r.total}`}</Text>
              <Text dimColor>{` ${`${percent}%`.padStart(PERCENT_WIDTH)}`}</Text>
              {r.note && (
                <Text color={r.color} bold>
                  {` ${r.note}`}
                </Text>
              )}
            </Box>
          )
        })}
      </Box>
    )
  }

  return (
    <Box flexDirection="column" paddingX={1}>
      {visible.map(r => {
        const { filled, percent } = progressOf(r.done, r.total, barWidth)
        return (
          <Box key={`row:${r.name}`} flexDirection="row" gap={1}>
            <Text color={r.color}>{r.glyph}</Text>
            <Box key="label" width={labelWidth} flexShrink={0}>
              <Text wrap="truncate">{r.label}</Text>
            </Box>
            {barOf(r, filled)}
            <Text>{`${r.done}/${r.total}`}</Text>
            <Text dimColor>{`${percent}%`.padStart(PERCENT_WIDTH)}</Text>
            {r.note && (
              <Text color={r.color} bold>
                {r.note}
              </Text>
            )}
            {canClick && <Button key={`dismiss:${r.name}`} label="×" plain dimColor onPress={dismiss(r.name)} />}
          </Box>
        )
      })}
      {backgroundRows({ Box, Text }, running, columns)}
    </Box>
  )
}

// Runs a question or a plan approval with the count of waiting questions raised. A subagent's question goes to Claude, not to the
// person, and does not count.
async function whileAsked<T>($: Engine, tool: string, agentId: string | undefined, run: () => Promise<T>): Promise<T> {
  if (agentId !== undefined) return run()
  await safely($, tool, () => update($, questions, n => n + 1))
  try {
    return await run()
  } finally {
    // Never below zero, should the count have been reset while the question was open. The test kit has no state to reset, so this
    // guard is the one line that no test reaches.
    await safely($, tool, () => update($, questions, n => Math.max(0, n - 1)))
  }
}

export const register: Register = (on, options) => {
  const timing = timingOf(options)

  on('tool.call', { tool: 'TodoWrite' }, async ($, e, next) => {
    const r = await next(e)
    if (!counts(e, r) || !Array.isArray(e.todos)) return r
    const todos = e.todos
    await safely($, 'TodoWrite', () =>
      touch($, BUILTIN, timing, () => todos.map((todo, i) => ({ id: `todo${i}`, subject: plain(todo?.content), status: statusOf(todo?.status, 'pending') }))),
    )
    return r
  })

  on('tool.call', { tool: 'TaskCreate' }, async ($, e, next) => {
    const r = await next(e)
    if (!counts(e, r)) return r
    // The id the tool answers with is the one TaskUpdate names; without one the item still gets an id of its own.
    const made = (r as CreatedResult).result?.task?.id ?? e.tool_use_id
    await safely($, 'TaskCreate', async () => {
      // The list of the host replaces the one of the line only when it tells of open tasks besides the new one: a new list starts as ever.
      await takeOver(
        $,
        timing,
        () => isFirstAsk($),
        listed => hasOpen(listed, String(made)),
      )
      await touch($, BUILTIN, timing, tasks => {
        const id = String(made ?? `created${tasks.length}`)
        // The list taken over from the host already has the new task.
        return tasks.some(t => t.id === id) ? tasks : [...tasks, { id, subject: plain(e.subject), status: 'pending' }]
      })
    })
    return r
  })

  on('tool.call', { tool: 'TaskUpdate' }, async ($, e, next) => {
    const r = await next(e)
    // The tool answers `success: false` (with an `error`) for an update it did not make: then nothing changed.
    if (!counts(e, r) || (r as UpdatedResult).result?.success === false) return r
    const id = String(e.taskId)
    await safely($, 'TaskUpdate', async () => {
      // A task the line does not hold may be one of a list it was never told about.
      const isTaken = await takeOver(
        $,
        timing,
        async () => (await isFirstAsk($)) || !(await holds($, id)),
        // The host no longer lists a deleted task, so the open tasks that are left say that there is something to show.
        listed => (e.status === 'deleted' ? hasOpen(listed) : listed.some(t => t.id === id)),
      )
      // The list of the host has the change in it already.
      if (isTaken) return
      await touch($, BUILTIN, timing, tasks =>
        e.status === 'deleted'
          ? tasks.filter(t => t.id !== id)
          : tasks.map(t =>
              t.id === id ? { ...t, subject: (e.subject === undefined ? '' : plain(e.subject)) || t.subject, status: statusOf(e.status, t.status) } : t,
            ),
      )
    })
    return r
  })

  // The to-do list claude-mem keeps for a project: fields {task, status}; a call without `task` is list state, not an item.
  on('tool.call', { tool: WORK_STATE }, async ($, e, next) => {
    // The number is taken before the tool runs: it says in which order Claude issued the calls, whatever order they answer in.
    const seq = issue()
    const r = await next(e)
    const { fields, list } = e as unknown as WorkStateInput
    const name = typeof list === 'string' ? plain(list, LIST_MAX) : ''
    const task = typeof fields?.task === 'string' ? plain(fields.task) : ''
    if (!counts(e, r) || !name) return r
    // The state of the list itself: claude-mem closes a list when it is written with the status done and no task. The line lets the
    // list go, so that the next task of that name starts a new one and does not grow a list of everything the name ever held.
    if (fields?.task === undefined && fields?.status === 'done') {
      await safely($, 'work_state_write', () => touch($, name, timing, closeTasks(name, seq)))
      return r
    }
    if (!task) return r
    await safely($, 'work_state_write', () =>
      touch(
        $,
        name,
        timing,
        writeTask(name, task, old => ({ id: task, subject: task, status: statusOf(fields?.status, old?.status ?? 'pending') }), seq),
      ),
    )
    return r
  })

  // The task list of the desktop app, which asks Claude to keep it in place of the todo tools: the whole plan as `items`, or a step
  // by `advance` (the active step is done, the next pending one starts) or by `done` and `start` (1-based).
  on('tool.call', { tool: PLAN }, async ($, e, next) => {
    const r = await next(e)
    if (!counts(e, r)) return r
    const { items, advance, done, start } = e as unknown as PlanInput
    const at = (n: unknown) => (typeof n === 'number' ? n - 1 : -1)
    await safely($, 'update_plan', () =>
      touch($, BUILTIN, timing, tasks => {
        if (Array.isArray(items)) return items.map((item, i) => ({ id: `plan${i}`, subject: plain(item?.content), status: statusOf(item?.status, 'pending') }))
        let steps = tasks
        if (advance === true) {
          const active = steps.findIndex(t => t.status === 'active')
          steps = withStatus(steps, active, 'done')
          const pending = steps.findIndex(t => t.status === 'pending')
          steps = withStatus(steps, pending, 'active')
        }
        // `start` first, so a step named in both ends done.
        steps = withStatus(steps, at(start), 'active')
        for (const n of Array.isArray(done) ? done : []) steps = withStatus(steps, at(n), 'done')
        return steps
      }),
    )
    return r
  })

  // The wrap-up that ends a turn in the desktop app checks off its task list.
  on('tool.call', { tool: WRAP_UP }, async ($, e, next) => {
    const r = await next(e)
    if (!counts(e, r)) return r
    await safely($, 'wrap_up', () =>
      touch($, BUILTIN, timing, tasks => (tasks.every(t => t.status === 'done') ? null : tasks.map(t => ({ ...t, status: 'done' as const })))),
    )
    return r
  })

  // A check that fails turns the line red; the same check passing again turns it back. Other commands never count. A result with the
  // error flag is a run only when the command ran: its text then starts with `Exit code N`. A call that a hook blocked or the
  // person refused also comes with the error flag (measured), but with another text. An interrupt or a timeout comes with
  // `Exit code 137` or `143` and one more line, which `ranAndFailed` reads as cut off. None of them says anything about the check:
  // it neither turns the line red nor takes the red away. Whether a run failed or passed is decided by `verdictOf`, since an exit
  // code of 0 does not always mean that the check passed.
  on('tool.call', { tool: 'Bash' }, async ($, e, next) => {
    const r = await next(e)
    // The row of a task comes first: a subagent's call and a command that is no check start one as well.
    const started = (r as BashResult).result
    if (started?.backgroundEndsWithFinalResponse !== true) await noteStart($, e, r, 'shell', started?.backgroundTaskId, e.command)
    if (e.agentId !== undefined || r.deny !== undefined) return r
    const checks = checksOf(String(e.command ?? ''))
    if (checks.length === 0) return r
    if (r.isError && !ranAndFailed(r.text)) return r
    // A command started in the background is answered at once, without an error flag and before it has run: it neither passed nor failed.
    if (e.run_in_background === true || typeof started?.backgroundTaskId === 'string') return r
    await safely($, 'Bash', async () => {
      const verdict = verdictOf({ command: String(e.command), isError: r.isError === true, hidden: started?.hiddenRunFailure, text: r.text })
      if (verdict === 'failed') await update($, failure, () => failureKey(checks))
      if (verdict === 'passed') await update($, failure, current => (current !== null && hasPassed(current, checks) ? null : current))
    })
    return r
  })

  // A subagent sent to the background, and a monitor. Of the input only the description is read.
  on('tool.call', { tool: 'Agent' }, async ($, e, next) => {
    const r = await next(e)
    const started = (r as AgentResult).result
    if (started?.status === 'async_launched') await noteStart($, e, r, 'subagent', started.agentId)
    return r
  })
  on('tool.call', { tool: 'Monitor' }, async ($, e, next) => {
    const r = await next(e)
    const started = (r as MonitorResult).result
    if (started?.endsWithFinalResponse !== true) await noteStart($, e, r, 'monitor', started?.taskId)
    return r
  })

  // A subagent that Claude continues with `SendMessage` has no call that answers with its id, but raises `agent.spawn` with `resume`, the
  // id and the `description` of its first start (measured: Claude Code 2.1.358). Only these, `background` and what tells a teammate or
  // a workflow agent are read, never the prompt.
  on('agent.spawn', async ($, e, next) => {
    const r = await next(e)
    const id = e.resume?.agentId
    if (id === undefined || !e.background || e.isTeammate || e.workflow) return r
    await noteStart($, { description: e.description }, r, 'subagent', id)
    return r
  })

  // The host reports nothing for a shell or a monitor that Claude stopped itself. Of the result only `task_id` is read.
  on('tool.call', { tool: 'TaskStop' }, async ($, e, next) => {
    const r = await next(e)
    const id = (r as TaskStopResult).result?.task_id
    if (isRefusedOrFailed(r) || typeof id !== 'string') return r
    await safely($, 'TaskStop', () => update($, background, all => withoutTask(all, id, true)))
    return r
  })

  // Claude asks: the line turns yellow until the person has answered, however many questions are open at once.
  on('tool.call', { tool: 'AskUserQuestion' }, ($, e, next) => whileAsked($, 'AskUserQuestion', e.agentId, () => next(e)))
  on('tool.call', { tool: 'ExitPlanMode' }, ($, e, next) => whileAsked($, 'ExitPlanMode', e.agentId, () => next(e)))

  // The host's stop carries what runs in the background (measured: Claude Code 2.1.287 to 2.1.358). Of each task the id, the kind and the
  // description are read, and the command only to compare it with the description. The stop itself is not touched: whatever the hooks
  // beneath answer goes up as it is. The list is written before the answer, since the line is drawn right after the reply and a veto
  // beneath makes the host go on, which ends in the next stop with the new list.
  on('classic.Stop', async ($, e, next) => {
    const items = itemsOf((e as { background_tasks?: unknown }).background_tasks)
    await safely($, 'Stop', () => update($, background, before => withStarters(items, before)))
    return next(e)
  })

  // The end of a task, as soon as the host puts its notification on the queue (measured: Claude Code 2.1.314 to 2.1.358; 2.1.287 puts
  // nothing there). The queue also carries other texts, such as a prompt typed while an answer runs: see `endOf` for what is read of them.
  // The message goes on as the hooks beneath answer it. No other door of the session is hooked.
  on('session.append', { door: 'queue' }, async ($, e, next) => {
    const r = await next(e)
    await safely($, 'queue', async () => {
      const block = e.message.content[0]
      const end = endOf(block?.type === 'text' ? block.text : undefined)
      if (end) await update($, background, all => withoutTask(all, end.id, end.isStopped))
    })
    return r
  })

  on('session.start', async ($, e, next) => {
    await safely($, 'session.start', () => $.command.register({ name: 'task-line', description: 'Show or hide the task line', immediate: true }))
    const r = await next(e)
    // A list with every task finished is no news, and an empty answer changes nothing: the host drops a finished list after a few seconds.
    await takeOver($, timing, () => isFirstAsk($), hasOpen)
    return r
  })

  on('command.run', { command: 'task-line' }, async $ => {
    const wasOff = await safely($, 'task-line', async () => {
      const was = await read($, isOff)
      await update($, isOff, () => !was)
      return was
    })
    return { text: wasOff === null ? 'Task line could not be switched.' : wasOff ? 'Task line shown.' : 'Task line hidden.' }
  })

  // Every plugin beneath keeps drawing: next(e) first, the line below its output.
  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const below = await next(e)
    if (e.props.hasSurvey) return below
    const line = await safely($, 'AbovePrompt', () => lineOf($, e as RenderInput, e.props.bodyColumns || DEFAULT_COLUMNS, timing))
    if (!line) return below
    const { Box } = $.ui.resolve(e)
    return (
      <Box flexDirection="column">
        {below}
        {line}
      </Box>
    )
  })

  // In the terminal a question replaces the prompt area, so the band is not drawn then: the line goes above the dialog instead.
  on('ui.render', { component: 'AskUserQuestion' }, async ($, e, next) => {
    const below = await next(e)
    // The desktop app keeps the band below its dialog (seen by hand: a line above it showed the list twice).
    if ((e as RenderInput).surface === 'desktop') return below
    const line = await safely($, 'AskUserQuestion', () => lineOf($, e as RenderInput, (e as RenderInput).viewport?.columns || DEFAULT_COLUMNS, timing, true))
    if (!line) return below
    const { Box } = $.ui.resolve(e)
    return (
      <Box flexDirection="column">
        {line}
        {below}
      </Box>
    )
  })
}
