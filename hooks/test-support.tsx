// What the tests share: the host's drawing and tool answers as a test says them, and the questions a test asks of a mounted line.

import { mock } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'

export type TestEngine = Parameters<TestBody>[0]
export type TestOn = Parameters<TestBody>[1]
export type Band = Awaited<ReturnType<typeof mountBand>>

export const WORK_STATE = 'mcp__plugin_claude-mem_mcp-search__work_state_write'

// The props of the band that the mod reads. The host's `scroll` and `view` it never reads, so the tests leave them out.
const props = { hasSurvey: false, isWorking: false, maxRows: 20, bodyColumns: 120 }

export const mountBand = ($: TestEngine, surface: 'terminal' | 'desktop' = 'terminal', extra: object = {}) =>
  $.ui.mount({ plugin: 'task-line', surface, component: 'AbovePrompt', props: { ...props, ...extra } as never })

// A tool call as a test says it: plain data. The engine's input type for it is wider than a test needs.
export const call = ($: TestEngine, input: object) => $.tool.call(input as never)

// One item of a claude-mem list, as the tool call says it.
export const item = ($: TestEngine, list: string, task: string, status: string) => call($, { tool: WORK_STATE, list, fields: { task, status } })

export const runCommand = ($: TestEngine, command: string) => $.command.run({ command, args: '' } as never)

type ToolCall = { tool: string; agentId?: string; command?: string; [key: string]: unknown }

// The answer of every tool, whatever `answer` returns for the call.
export const answering = (on: TestOn, answer: (e: ToolCall) => unknown) => on('tool.call', async (_, e) => (await answer(e as ToolCall)) as never)
export const answerOk = (on: TestOn) => answering(on, () => ({ result: {}, text: 'ok' }))

// The engine's own drawing beneath the mod: the plugins beneath keep drawing.
export const engine = (on: TestOn) =>
  on('ui.render', ($, e) => {
    const { Text } = $.ui.resolve(e)
    return <Text>engine</Text>
  })

// What a command that ran and failed answers (measured): the error flag, and the text starts with the exit code.
export const failedRun = { isError: true, text: 'Exit code 1\nboom' }

export const todo = (content: unknown, status: unknown) => ({ content, status, activeForm: String(content) })
export const todos = (total: number, done: number) => Array.from({ length: total }, (_, i) => todo(`Step ${i}`, i < done ? 'completed' : 'pending'))

export const has = async (band: Band, text: string | RegExp) => (await band.find({ text })) !== undefined
// `find` with a string matches a part of the text: where the whole text counts, this is the test for it
export const exactly = (text: string) => new RegExp(`^${text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`)
export const filled = async (band: Band) => ((await band.find({ key: 'bar' }))?.text.split('━').length ?? 1) - 1
export const barCells = async (band: Band) => (await band.find({ key: 'bar' }))?.text.length

// What the host answers a stop with when nothing else does: nothing to say. The kit has no implementation of its own for it.
export const stopBeneath = (on: TestOn) => on('classic.Stop', () => ({}) as never)

// A row of background tasks in the band, as the kit shows it: its text is the texts of the row joined (glyph, description, kind, +N).
// The kit types the children of a node as unknown.
export type BackgroundRow = { text: string; children: { props: Record<string, unknown> }[] }
export const bgRows = async (band: Band) =>
  (await band.findAll({ type: 'Box' })).filter(b => String(b.props.key ?? '').startsWith('background:')) as unknown as BackgroundRow[]

// What the host puts on the queue about a task, as measured with Claude Code 2.1.358. Paths and long notes are cut to `…`.
const notification = (lines: string[]) => ['<task-notification>', ...lines, '</task-notification>'].join('\n')
const monitorEvent = (id: string, name: string, event: string) =>
  notification([`<task-id>${id}</task-id>`, `<summary>Monitor event: "${name}"</summary>`, `<event>${event}</event>`])

// The end of a task as the host words it, for any id and status.
export const endText = (id: string, status = 'completed') =>
  notification([
    `<task-id>${id}</task-id>`,
    '<tool-use-id>toolu_018kBiWXhmF1yuPbYsjYzyWe</tool-use-id>',
    `<output-file>/…/tasks/${id}.output</output-file>`,
    `<status>${status}</status>`,
    `<summary>Background command "Run sleep 90.61 in background" ${status} (exit code 0)</summary>`,
  ])

export const notifications = {
  shellEnd: endText('b2dwzifl9'),
  agentWaiting: notification([
    '<task-id>a9f802ea2e3941d90</task-id>',
    '<tool-use-id>toolu_01FdnvN6Soh5bsh9zFdagqWM</tool-use-id>',
    '<output-file>/…/tasks/a9f802ea2e3941d90.output</output-file>',
    '<status>completed</status>',
    '<summary>Agent "fg-agent" is waiting on its own background work</summary>',
    '<note>This agent stopped with background work of its own still running. …</note>',
    '<result>…</result>',
    '<usage><subagent_tokens>20982</subagent_tokens><tool_uses>1</tool_uses><duration_ms>4829</duration_ms></usage>',
  ]),
  agentKilled: notification([
    '<task-id>a04ede4b3daf7835a</task-id>',
    '<tool-use-id>toolu_013MAMMk4eDxnSniFjM9bB54</tool-use-id>',
    '<output-file>/…/tasks/a04ede4b3daf7835a.output</output-file>',
    '<status>killed</status>',
    '<summary>Agent "victim" was stopped by Claude</summary>',
    '<note>A task-notification fires each time this agent stops …</note>',
  ]),
  monitorOutput: monitorEvent('bzcya10br', 'fg-monitor', 'tick'),
  monitorExpired: monitorEvent('bk1m033n7', 'mon-busy', '[Monitor expired after 30s with 1 event delivered. Re-arm it if you still need the watch.]'),
  monitorExpiredSilent: monitorEvent(
    'bgh5vefvg',
    'sub-mon',
    '[Monitor expired after 30s with no events delivered. Re-arm it if you still need the watch \u2014 and widen the filter if silence was unexpected.]',
  ),
  monitorStopped: monitorEvent('bstop1234', 'page', '[Monitor stopped]'),
  agentReport: '<agent-message from="a632d0de92d6b5f39">\n[Subagent hand-back] The text below is the final report of a subagent …',
}

// The session of the kit, which `$.session.append` needs. The types of the kit do not name it, and the kit of 2.1.287 has no `mock.session`.
export const mockSession = (on: TestOn) => (mock as never as { session: (on: TestOn) => void }).session(on)

// A row of the session, by default one of the queue. The engine's type for the arguments names no door.
export const append = ($: TestEngine, text: string, door = 'queue') =>
  $.session.append({ door, message: { type: 'user', role: 'user', content: [{ type: 'text', text }] } } as never)
