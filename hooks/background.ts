// The background work of the session: what runs, as far as the line knows it from the host.

import type { Item, RunningTask } from '../types'
import { TYPE_MAX, fit, plain, width } from './cells'

// How many tasks the line names. The rest is a count.
export const SHOWN_MAX = 2

// What the call was about, from the description Claude gave. The command is only compared with it: the host puts the command there when the
// call had none, so a description equal to it counts as missing. A description that is missing or empty is no label (`null`), so that one
// that reads like the kind (`shell`) is still a label.
export const labelOf = (description: unknown, command: unknown): string | null => (description === command ? null : plain(description) || null)

// The tasks of the `background_tasks` the host sends with a stop, in its order. Of each entry the `id`, the `type` and the `description` are
// read, and the `command` as `labelOf` says. A kind the host names without text counts as `task`. Entries that are no objects do not count.
// A missing field or a non-list is an empty list. The host does not say which subagent started a task (see `withStarters`).
export function itemsOf(tasks: unknown): RunningTask[] {
  if (!Array.isArray(tasks)) return []
  const items: RunningTask[] = []
  for (const entry of tasks) {
    if (typeof entry !== 'object' || entry === null) continue
    const { id, type, description, command } = entry as { id?: unknown; type?: unknown; description?: unknown; command?: unknown }
    items.push({ id: typeof id === 'string' ? id : null, label: labelOf(description, command), type: plain(type, TYPE_MAX) || 'task', startedBy: null })
  }
  return items
}

// The list of a stop, with the starter the mod noted for every id the host still names.
export const withStarters = (tasks: RunningTask[], before: RunningTask[]): RunningTask[] =>
  tasks.map(task => ({ ...task, startedBy: before.find(old => old.id !== null && old.id === task.id)?.startedBy ?? null }))

// The list with a task that just started: at the end, or in place of the one with the same id.
export const withTask = (tasks: RunningTask[], task: RunningTask): RunningTask[] =>
  tasks.some(old => old.id === task.id) ? tasks.map(old => (old.id === task.id ? task : old)) : [...tasks, task]

// What the end of a task looks like on the queue (measured, Claude Code 2.1.314 to 2.1.358). The text of the host is not documented.
const NOTIFICATION = '<task-notification>'
// A monitor that expires or is stopped sends no status: its event starts with one of these.
const MONITOR_ENDS = ['[Monitor expired after ', '[Monitor stopped]']

// The task whose end a text of the queue reports, or null. Only a text that starts as a notification is read further, and of it the part
// before `<summary>`: the id and the status, so that output quoted further down cannot end a task. Without a status, the start of the
// event is compared as well. Any status is an end.
export function endOf(text: unknown): { id: string; isStopped: boolean } | null {
  if (typeof text !== 'string' || !text.startsWith(NOTIFICATION)) return null
  const summary = text.indexOf('<summary>')
  if (summary < 0) return null
  const head = text.slice(0, summary)
  const id = /<task-id>([^<]+)<\/task-id>/.exec(head)?.[1]
  if (!id) return null
  const status = /<status>([^<]*)<\/status>/.exec(head)?.[1]
  if (status !== undefined) return { id, isStopped: status === 'killed' }
  const close = text.indexOf('</summary>', summary)
  if (close < 0) return null
  const event = text.slice(close + '</summary>'.length).trimStart()
  return MONITOR_ENDS.some(end => event.startsWith(`<event>${end}`)) ? { id, isStopped: false } : null
}

// The list without a task that ended. A subagent that was killed or stopped takes the shells and monitors it started along: the host ends
// them with it and reports nothing for them. After any other end they run on.
export const withoutTask = (tasks: RunningTask[], id: string, isStopped: boolean): RunningTask[] =>
  tasks.filter(task => task.id !== id && !(isStopped && task.startedBy === id && (task.type === 'shell' || task.type === 'monitor')))

// A description in fewer cells than this is no help, and an ellipsis alone says nothing: it goes whole.
export const LABEL_MIN = 4

// The description in `room` cells: whole when it fits, cut with an ellipsis (not padded) when it does not, `null` when the room is
// under LABEL_MIN.
export const labelIn = (label: string, room: number): string | null => (room < LABEL_MIN ? null : width(label) <= room ? label : fit(label, room).trimEnd())

// How a row of the band is drawn in `columns` columns (the room is the band less its padding). The description gives way first; the kind
// is cut only when it does not fit even alone, to one cell at least; `+N` (`more`) is never cut. `label` is `null` when there is no
// description to draw, `kindInPlace` when the kind stands where the description would (the task had none).
export function rowShapeOf(item: Item, more: number, columns: number): { label: string | null; type: string; kindInPlace: boolean } {
  const room = columns - 2
  // glyph, gap, kind, and the gap and `+N` of the last row
  const tail = more > 0 ? 1 + width(`+${more}`) : 0
  const label = item.label === null ? null : labelIn(item.label, room - (2 + width(item.type) + tail) - 1)
  if (label !== null) return { label, type: item.type, kindInPlace: false }
  const kindRoom = room - 2 - tail
  const type = width(item.type) > kindRoom ? fit(item.type, Math.max(1, kindRoom)).trimEnd() : item.type
  return { label: null, type, kindInPlace: item.label === null }
}
