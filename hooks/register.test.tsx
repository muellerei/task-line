import { test, expect, mock } from 'claude-code/testing'

import {
  WORK_STATE,
  answerOk,
  answering,
  append,
  bgRows,
  call,
  endText,
  engine,
  failedRun,
  has,
  item,
  mountBand,
  notifications,
  runCommand,
  stopBeneath,
  todo,
  todos,
  mockSession,
} from './test-support'
import type { TestEngine } from './test-support'

const surfaces = ['terminal', 'desktop'] as const

for (const surface of surfaces) {
  test(`${surface}: a todo list is one line, the plugins beneath keep drawing, a finished list goes away`, async ($, on) => {
    const clock = mock.clock(on)
    engine(on)
    answerOk(on)

    const band = await mountBand($, surface)

    // Nothing to show: only what the engine draws.
    expect(await band.find({ text: 'engine' })).toBeDefined()
    expect(await band.find({ text: /\d\/\d/ })).toBeUndefined()

    await call($, {
      tool: 'TodoWrite',
      todos: [
        { content: 'Read the code', status: 'completed', activeForm: 'Reading' },
        { content: 'Write tests', status: 'in_progress', activeForm: 'Writing' },
        { content: 'Ship it', status: 'pending', activeForm: 'Shipping' },
      ],
    })

    expect(await band.find({ text: 'engine' })).toBeDefined()
    expect(await band.find({ text: 'Write tests' })).toBeDefined()
    expect(await band.find({ text: '1/3' })).toBeDefined()
    expect(await band.find({ text: /33%/ })).toBeDefined()

    await call($, {
      tool: 'TodoWrite',
      todos: [
        { content: 'Read the code', status: 'completed', activeForm: 'Reading' },
        { content: 'Write tests', status: 'completed', activeForm: 'Writing' },
        { content: 'Ship it', status: 'completed', activeForm: 'Shipping' },
      ],
    })

    expect(await band.find({ text: 'Done' })).toBeDefined()
    expect(await band.find({ text: '3/3' })).toBeDefined()

    await clock.advance(21_000)

    expect(await band.find({ text: 'engine' })).toBeDefined()
    expect(await band.find({ text: '3/3' })).toBeUndefined()
    // A band drawn later, as after a reload that dropped the timer, does not show it either.
    const later = await mountBand($, surface)
    expect(await later.find({ text: '3/3' })).toBeUndefined()
  })
}

test('work_state_write items make a list named after the list, a call without task is ignored', async ($, on) => {
  mock.clock(on)
  engine(on)
  answerOk(on)
  const band = await mountBand($, 'terminal')
  const write = (fields: Record<string, string>) => call($, { tool: 'mcp__plugin_claude-mem_mcp-search__work_state_write', list: 'release', fields })

  await write({ status: 'doing' })
  expect(await band.find({ text: /\d\/\d/ })).toBeUndefined()

  await write({ task: 'Tag it', status: 'doing' })
  await write({ task: 'Publish', status: 'todo' })
  expect(await band.find({ text: 'release: Tag it' })).toBeDefined()
  expect(await band.find({ text: '0/2' })).toBeDefined()

  await write({ task: 'Tag it', status: 'done' })
  expect(await band.find({ text: '1/2' })).toBeDefined()
})

test('a subagent, a failed call and a survey leave the line alone', async ($, on) => {
  mock.clock(on)
  engine(on)
  let isError = false
  answering(on, () => ({ result: {}, text: 'ok', ...(isError && failedRun) }))
  const band = await mountBand($, 'terminal')
  const todos = [{ content: 'One', status: 'pending', activeForm: 'One' }]

  await call($, { tool: 'TodoWrite', todos, agentId: 'a1' })
  expect(await band.find({ text: /\d\/\d/ })).toBeUndefined()

  isError = true
  await call($, { tool: 'TodoWrite', todos })
  expect(await band.find({ text: /\d\/\d/ })).toBeUndefined()

  isError = false
  await call($, { tool: 'TodoWrite', todos })
  expect(await band.find({ text: '0/1' })).toBeDefined()

  const survey = await mountBand($, 'terminal', { hasSurvey: true })
  expect(await survey.find({ text: '0/1' })).toBeUndefined()
  expect(await survey.find({ text: 'engine' })).toBeDefined()
})

test('the bar takes a share of the width, within its limits, and the row never drops below the minimum', async ($, on) => {
  mock.clock(on)
  engine(on)
  answerOk(on)
  const bar = async (bodyColumns: number) => {
    const band = await mountBand($, 'terminal', { bodyColumns })
    return (await band.find({ key: 'bar' }))?.text.length
  }
  await call($, { tool: 'TodoWrite', todos: [todo('Write tests', 'in_progress'), todo('Ship it', 'pending')] })

  const wide = await bar(200)
  const medium = await bar(80)
  const narrow = await bar(40)
  expect(wide).toBe(60)
  expect(medium).toBe(32)
  expect(narrow).toBeGreaterThanOrEqual(10)
  expect(narrow).toBeLessThan(medium!)
})

test('a question turns the line yellow until it is answered, a subagent or a finished list never waits', async ($, on) => {
  mock.clock(on)
  engine(on)
  let answer: (() => void) | undefined
  answering(on, async e => {
    if (e.tool === 'AskUserQuestion' || e.tool === 'ExitPlanMode') await new Promise<void>(resolve => (answer = resolve))
    return { result: {}, text: 'ok' }
  })
  const band = await mountBand($, 'terminal')
  const waiting = async () => (await band.find({ text: 'needs you' })) !== undefined
  const ask = (tool: string, extra: object = {}) => call($, { tool, questions: [], ...extra })

  await call($, { tool: 'TodoWrite', todos: [todo('Write tests', 'in_progress'), todo('Ship it', 'pending')] })
  expect(await waiting()).toBe(false)

  for (const tool of ['AskUserQuestion', 'ExitPlanMode']) {
    const pending = ask(tool)
    await Promise.resolve()
    expect(await waiting()).toBe(true)
    answer?.()
    await pending
    expect(await waiting()).toBe(false)
  }

  // A subagent's question goes to Claude, not to the person.
  const sub = ask('AskUserQuestion', { agentId: 'a1' })
  await Promise.resolve()
  expect(await waiting()).toBe(false)
  answer?.()
  await sub

  // A finished list does not wait.
  await call($, { tool: 'TodoWrite', todos: [todo('Write tests', 'completed')] })
  const done = ask('AskUserQuestion')
  await Promise.resolve()
  expect(await waiting()).toBe(false)
  answer?.()
  await done
})

test('a failing test or build command turns the line red, until it passes or a task moves on; other commands never count', async ($, on) => {
  mock.clock(on)
  engine(on)
  let exits = new Set<string>()
  answering(on, e => ({ result: {}, text: 'ok', ...(e.tool === 'Bash' && exits.has(String(e.command)) && failedRun) }))
  const band = await mountBand($, 'terminal')
  const run = (command: string, extra: object = {}) => call($, { tool: 'Bash', command, ...extra })
  const failed = async (check: string) => (await band.find({ text: `${check} failed` })) !== undefined
  const list = (...statuses: string[]) => call($, { tool: 'TodoWrite', todos: statuses.map((s, i) => todo(`Step ${i}`, s)) })

  await list('in_progress', 'pending')
  expect(await band.find({ text: '✕' })).toBeUndefined()

  // A failing command that is no check does not count, nor does a failing check in a subagent.
  exits = new Set(['grep nothing file', 'cd app && npm test -- --watch=false', 'pytest -x'])
  await run('grep nothing file')
  await run('pytest -x', { agentId: 'a1' })
  expect(await band.find({ text: '✕' })).toBeUndefined()

  // A failing check turns the line red and names the check.
  await run('cd app && npm test -- --watch=false')
  expect(await band.find({ text: '✕' })).toBeDefined()
  expect(await failed('npm test')).toBe(true)

  // Another check passing does not clear it; the same check passing, with other arguments, does.
  await run('npm run build')
  expect(await failed('npm test')).toBe(true)
  await run('npm test -- --coverage')
  expect(await failed('npm test')).toBe(false)
  expect(await band.find({ text: '✕' })).toBeUndefined()

  // A task moving on clears it, a list sent again unchanged does not.
  await run('cd app && npm test -- --watch=false')
  expect(await failed('npm test')).toBe(true)
  await list('in_progress', 'pending')
  expect(await failed('npm test')).toBe(true)
  await list('done', 'in_progress')
  expect(await failed('npm test')).toBe(false)

  // A pytest failure is named too, and a finished list is never red.
  await run('pytest -x')
  expect(await failed('pytest')).toBe(true)
  await list('done', 'done')
  expect(await band.find({ text: '✕' })).toBeUndefined()
  expect(await band.find({ text: '✓' })).toBeDefined()
})

test('a command that was interrupted, ran into its timeout or went to the background neither turns the line red nor clears it', async ($, on) => {
  mock.clock(on)
  engine(on)
  let answer: object = {}
  answering(on, e => ({ result: {}, text: 'ok', ...(e.tool === 'Bash' && answer) }))
  const band = await mountBand($, 'terminal')
  const run = (command: string, extra: object = {}) => call($, { tool: 'Bash', command, ...extra })
  const red = async () => (await band.find({ text: 'npm test failed' })) !== undefined
  await call($, { tool: 'TodoWrite', todos: [todo('Step 0', 'in_progress'), todo('Step 1', 'pending')] })

  // measured: the tool answers both with the error flag and the code of the signal that ended the command, then one more line
  answer = { isError: true, text: 'Exit code 137\n[Request interrupted by user for tool use]' }
  await run('npm test')
  expect(await red()).toBe(false)
  answer = { isError: true, text: 'Exit code 143\nCommand timed out after 1s' }
  await run('npm test', { timeout: 1000 })
  expect(await red()).toBe(false)

  // a real failure counts, also when its output names a timeout
  answer = { isError: true, text: 'Exit code 1\nrun\nCommand timed out after 5s in a test' }
  await run('npm test')
  expect(await red()).toBe(true)

  // started in the background: answered at once, without the error flag, before it has run (measured). The red stays.
  answer = { text: 'Command running in background with ID: b1', result: { backgroundTaskId: 'b1' } }
  await run('npm test')
  expect(await red()).toBe(true)
  answer = {}
  await run('npm test', { run_in_background: true })
  expect(await red()).toBe(true)

  // a run that finished with 0 clears it
  await run('npm test')
  expect(await red()).toBe(false)
})

test('a finished list is not turned red by a check that fails after it', async ($, on) => {
  mock.clock(on)
  engine(on)
  answering(on, e => ({ result: {}, text: 'ok', ...(e.tool === 'Bash' && failedRun) }))
  const band = await mountBand($, 'terminal')
  await call($, { tool: 'TodoWrite', todos: todos(2, 2) })
  expect(await band.find({ text: 'Done' })).toBeDefined()

  await call($, { tool: 'Bash', command: 'npm test' })

  expect(await band.find({ text: '✕' })).toBeUndefined()
  expect(await band.find({ text: 'npm test failed' })).toBeUndefined()
  expect(await band.find({ text: '✓' })).toBeDefined()
  expect(await band.find({ text: 'Done' })).toBeDefined()
})

// [command, the check it is named by in the line]
const CHECKS: [string, string][] = [
  ['npm test', 'npm test'],
  ['pnpm run lint', 'pnpm run lint'],
  ['yarn build', 'yarn build'],
  ['bun test --watch', 'bun test'],
  ['npm run typecheck', 'npm run typecheck'],
  ['pytest -x tests/', 'pytest'],
  ['python3 -m pytest', 'python3 -m pytest'],
  ['npx vitest run', 'vitest'],
  ['jest --ci', 'jest'],
  ['tsc --noEmit', 'tsc'],
  ['eslint src', 'eslint'],
  ['ruff check .', 'ruff'],
  ['mypy pkg', 'mypy'],
  ['rspec spec/models', 'rspec'],
  ['bundle exec rspec', 'rspec'],
  ['vendor/bin/phpunit', 'phpunit'],
  ['just test', 'just test'],
  ['task test', 'task test'],
  ['deno test --allow-read', 'deno test'],
  ['cargo test', 'cargo test'],
  ['cargo clippy', 'cargo clippy'],
  ['go test ./...', 'go test'],
  ['mvn verify', 'mvn verify'],
  ['dotnet test', 'dotnet test'],
  ['./gradlew test', 'gradlew test'],
  ['./gradlew build --info', 'gradlew build'],
  ['./gradlew --no-daemon', 'gradlew'],
  ['make test', 'make test'],
  ['claude plugin validate .', 'claude plugin validate'],
  ['python3 -m unittest -v', 'python3 -m unittest'],
  ['python3 -m mypy pkg', 'python3 -m mypy'],
  ['python -m ruff check', 'python -m ruff'],
  ['python3 -u -B -m pytest', 'python3 -m pytest'],
  ['node --test', 'node --test'],
  ['node --import tsx --test test/', 'node --test'],
  ['prettier --check .', 'prettier --check'],
  ['prettier . -c', 'prettier --check'],
  ['staticcheck ./...', 'staticcheck'],
  ['swift test', 'swift test'],
  ['swift build', 'swift build'],
  ['biome check .', 'biome check'],
  ['biome ci', 'biome ci'],
  ['biome lint src', 'biome lint'],
  ['playwright test', 'playwright test'],
  ['pnpm vitest run', 'vitest'],
  ['pnpm -s exec vitest', 'vitest'],
  ['pnpm --filter web exec vitest', 'vitest'],
  ['pnpm dlx prettier --check .', 'prettier --check'],
  ['npm exec vitest', 'vitest'],
  ['npm exec -- eslint .', 'eslint'],
  ['npm x jest', 'jest'],
  ['yarn eslint src', 'eslint'],
  ['bunx vitest', 'vitest'],
  ['bun x tsc', 'tsc'],
  ['npx --no-install playwright test', 'playwright test'],
  ['npx -p typescript@5 tsc -p .', 'tsc'],
  ['npx @biomejs/biome lint', 'biome lint'],
  ['go tool staticcheck ./...', 'staticcheck'],
  ['make 2>&1', 'make'],
  ['make > log', 'make'],
]

const NOT_CHECKS = [
  'git status',
  'cat tasks.md',
  'taskset -c 0 ls',
  'just dance',
  'task list',
  'go run main.go',
  'cargo run',
  'ls -la',
  'grep -rn needle src',
  'node server.js',
  'node server.js --test',
  'prettier --write .',
  'swift run',
  'biome format',
  'python3 -m http.server',
  'pnpm exec cowsay vitest',
  'pnpm add -D vitest',
  'npm view jest',
  'playwright install',
  'go tool pprof cpu.out',
  'go run staticcheck',
  'make deploy > test',
]

test('every command of the table is a check named as expected, and the other commands are none', async ($, on) => {
  mock.clock(on)
  engine(on)
  const failing = new Set<string>()
  answering(on, e => ({ result: {}, text: 'ok', ...(e.tool === 'Bash' && failing.has(String(e.command)) && failedRun) }))
  const band = await mountBand($, 'terminal')
  const run = (command: string) => call($, { tool: 'Bash', command })
  await call($, { tool: 'TodoWrite', todos: [todo('Write tests', 'in_progress'), todo('Ship it', 'pending')] })

  for (const [command, check] of CHECKS) {
    failing.add(command)
    await run(command)
    expect(await band.find({ text: `${check} failed` }), `${command} fails as ${check}`).toBeDefined()
    // The same command passing again clears it.
    failing.delete(command)
    await run(command)
    expect(await band.find({ text: '✕' }), `${command} passes again`).toBeUndefined()
  }

  for (const command of NOT_CHECKS) {
    failing.add(command)
    await run(command)
    expect(await band.find({ text: '✕' }), `${command} is no check`).toBeUndefined()
  }
})

test('the line is dismissed by a button where there is a click, and /task-line hides and shows it', async ($, on) => {
  mock.clock(on)
  engine(on)
  answerOk(on)
  const terminal = await mountBand($, 'terminal')
  const desktop = await mountBand($, 'desktop')
  const shown = async (band: { find: (query: { text: string }) => Promise<unknown> }) => (await band.find({ text: '0/2' })) !== undefined
  const list = () => call($, { tool: 'TodoWrite', todos: [todo('Write tests', 'in_progress'), todo('Ship it', 'pending')] })

  await list()
  // A terminal band has no click, so no button either.
  expect(await terminal.find({ key: 'dismiss:Tasks' })).toBeUndefined()
  expect(await desktop.find({ key: 'dismiss:Tasks' })).toBeDefined()

  await runCommand($, 'task-line')
  expect(await shown(terminal)).toBe(false)
  expect(await shown(desktop)).toBe(false)
  expect(await terminal.find({ text: 'engine' })).toBeDefined()
  await runCommand($, 'task-line')
  expect(await shown(terminal)).toBe(true)
  expect(await shown(desktop)).toBe(true)

  await desktop.press({ key: 'dismiss:Tasks' })
  expect(await shown(desktop)).toBe(false)
  expect(await desktop.find({ text: 'engine' })).toBeDefined()
  // New activity on the list brings it back.
  await list()
  expect(await shown(desktop)).toBe(true)
})

test('two questions at once keep the line yellow until both are answered', async ($, on) => {
  mock.clock(on)
  engine(on)
  const answers: (() => void)[] = []
  answering(on, async e => {
    if (e.tool === 'AskUserQuestion') await new Promise<void>(resolve => answers.push(resolve))
    return { result: {}, text: 'ok' }
  })
  const band = await mountBand($, 'terminal')
  const waiting = async () => (await band.find({ text: 'needs you' })) !== undefined
  await call($, { tool: 'TodoWrite', todos: [todo('Write tests', 'in_progress'), todo('Ship it', 'pending')] })

  const first = call($, { tool: 'AskUserQuestion', questions: [] })
  const second = call($, { tool: 'AskUserQuestion', questions: [] })
  await Promise.resolve()
  expect(await waiting()).toBe(true)
  answers[0]?.()
  await first
  expect(await waiting()).toBe(true)
  answers[1]?.()
  await second
  expect(await waiting()).toBe(false)
})

test('a call with odd input is answered as the tool answered it', async ($, on) => {
  mock.clock(on)
  engine(on)
  answerOk(on)
  // The test kit hands over plain data only, so no input makes the line's own work throw: these two calls show that odd shapes pass. The
  // guard (`safely`) for a state write the host refuses is tested with the queue, further down.
  const malformed = await call($, { tool: 'TodoWrite', todos: [null] })
  expect(malformed.text).toBe('ok')
  const odd = await call($, { tool: 'mcp__plugin_claude-mem_mcp-search__work_state_write', list: {}, fields: { task: {} } })
  expect(odd.text).toBe('ok')
})

test('a call that was refused draws nothing, whichever tool made the list', async ($, on) => {
  mock.clock(on)
  engine(on)
  answering(on, () => ({ deny: 'no' }))
  const band = await mountBand($, 'terminal')
  const shown = async () => (await band.find({ text: /\d\/\d/ })) !== undefined
  await call($, { tool: 'TodoWrite', todos: [todo('Write tests', 'in_progress')] })
  await call($, { tool: 'TaskCreate', subject: 'Write tests', description: '', activeForm: '' })
  await call($, { tool: 'mcp__plugin_claude-mem_mcp-search__work_state_write', list: 'plan', fields: { task: 'A', status: 'doing' } })
  expect(await shown()).toBe(false)
})

test('a question to you shows yellow while a check has failed, and the red comes back after the answer', async ($, on) => {
  mock.clock(on)
  engine(on)
  const answers: (() => void)[] = []
  answering(on, async e => {
    if (e.tool === 'AskUserQuestion') await new Promise<void>(resolve => answers.push(resolve))
    return { result: {}, ...(e.tool === 'Bash' ? failedRun : { text: 'ok' }) }
  })
  const band = await mountBand($, 'terminal')
  const has = async (text: string) => (await band.find({ text })) !== undefined
  await call($, { tool: 'TodoWrite', todos: [todo('Write tests', 'in_progress')] })
  await call($, { tool: 'Bash', command: 'npm test' })
  expect(await has('✕')).toBe(true)

  const asked = call($, { tool: 'AskUserQuestion', questions: [] })
  await Promise.resolve()
  expect(await has('needs you')).toBe(true)
  expect(await has('✕')).toBe(false)
  answers[0]?.()
  await asked
  expect(await has('✕')).toBe(true)
})

test('TaskCreate and TaskUpdate make, move and drop the items of one list', async ($, on) => {
  mock.clock(on)
  engine(on)
  let id = 6
  answering(on, e => ({ result: e.tool === 'TaskCreate' ? { task: { id: String(++id) } } : {}, text: 'ok' }))
  const band = await mountBand($, 'terminal')
  const has = async (text: string | RegExp) => (await band.find({ text })) !== undefined

  await call($, { tool: 'TaskCreate', subject: 'Write tests', description: '', activeForm: '' })
  await call($, { tool: 'TaskCreate', subject: 'Ship it', description: '', activeForm: '' })
  expect(await has('0/2')).toBe(true)
  expect(await has('Write tests')).toBe(true)

  await call($, { tool: 'TaskUpdate', taskId: '7', status: 'in_progress' })
  await call($, { tool: 'TaskUpdate', taskId: '7', status: 'completed' })
  expect(await has('1/2')).toBe(true)
  expect(await has('Ship it')).toBe(true)

  await call($, { tool: 'TaskUpdate', taskId: '8', status: 'deleted' })
  expect(await has('1/1')).toBe(true)
  expect(await has('✓')).toBe(true)
})

test('the plan of the desktop app makes a list, moves on by step and ends at the wrap-up', async ($, on) => {
  mock.clock(on)
  engine(on)
  answerOk(on)
  const band = await mountBand($, 'desktop')
  const plan = (input: object) => call($, { tool: 'mcp__ccd_turn__update_plan', ...input })
  const step = (content: string, status: string) => ({ content, status })

  await plan({ items: [step('Read the code', 'in_progress'), step('Write tests', 'pending'), step('Ship it', 'pending')], scope: 'first_task' })
  expect(await has(band, 'Read the code')).toBe(true)
  expect(await has(band, '0/3')).toBe(true)

  await plan({ advance: true })
  expect(await has(band, 'Write tests')).toBe(true)
  expect(await has(band, '1/3')).toBe(true)
  // The next step is started, not only shown: working, not waiting.
  expect(await has(band, '●')).toBe(true)

  // A subagent's call does not count.
  await plan({ advance: true, agentId: 'a1' })
  expect(await has(band, '1/3')).toBe(true)

  // Out of order, 1-based.
  await plan({ done: [2], start: 3 })
  expect(await has(band, 'Ship it')).toBe(true)
  expect(await has(band, '2/3')).toBe(true)
  expect(await has(band, '●')).toBe(true)

  // The wrap-up checks off the list.
  await call($, { tool: 'mcp__ccd_turn__wrap_up', recap: 'All done.' })
  expect(await has(band, '3/3')).toBe(true)
  expect(await has(band, '✓')).toBe(true)
})

test('the button of one list hides that list and leaves the other', async ($, on) => {
  mock.clock(on)
  engine(on)
  answerOk(on)
  const band = await mountBand($, 'desktop')
  const write = (list: string, task: string) => item($, list, task, 'doing')
  const has = async (text: string) => (await band.find({ text })) !== undefined

  await write('alpha', 'First job')
  await write('beta', 'Second job')
  expect(await has('alpha: First job'), 'step 1: alpha: First job').toBe(true)
  expect(await has('beta: Second job'), 'step 2: beta: Second job').toBe(true)

  await band.press({ key: 'dismiss:alpha' })
  expect(await has('alpha: First job'), 'step 3: alpha: First job').toBe(false)
  expect(await has('beta: Second job'), 'step 4: beta: Second job').toBe(true)

  // The other way round: alpha comes back with new activity, then beta is dismissed.
  await write('alpha', 'Third job')
  expect(await has('alpha: First job'), 'step 5: alpha is back').toBe(true)
  await band.press({ key: 'dismiss:beta' })
  expect(await has('beta: Second job'), 'step 6: beta: Second job').toBe(false)
  expect(await has('alpha: First job'), 'step 7: alpha stays').toBe(true)
})

test('wide characters count as two cells, so the bar shrinks to keep the row inside the width', async ($, on) => {
  mock.clock(on)
  engine(on)
  answerOk(on)
  const bar = async (subject: string) => {
    const band = await mountBand($, 'terminal', { bodyColumns: 40 })
    await call($, { tool: 'TodoWrite', todos: [todo(subject, 'in_progress')] })
    return (await band.find({ key: 'bar' }))?.text.length
  }
  // Seven characters either way; the wide ones take 14 cells.
  expect(await bar('Write t')).toBe(16)
  expect(await bar('日本語のタスク')).toBe(12)
})

test('where the row has a dismiss button, the bar leaves its two cells', async ($, on) => {
  mock.clock(on)
  engine(on)
  answerOk(on)
  const bar = async (surface: (typeof surfaces)[number]) => {
    const band = await mountBand($, surface, { bodyColumns: 40 })
    await call($, { tool: 'TodoWrite', todos: [todo('x'.repeat(40), 'in_progress')] })
    return (await band.find({ key: 'bar' }))?.text.length
  }
  // A terminal band has no button, the desktop app has one: the label takes 14 of 40 columns either way, the bar gets what is left.
  expect(await bar('terminal')).toBe(12)
  expect(await bar('desktop')).toBe(10)
})

test('a finished list that has faded is forgotten, the next item of that list starts a new one', async ($, on) => {
  const clock = mock.clock(on)
  engine(on)
  answerOk(on)
  const band = await mountBand($, 'terminal')
  const write = (list: string, task: string, status: string) => item($, list, task, status)
  const has = async (text: string) => (await band.find({ text })) !== undefined

  await write('release', 'Tag it', 'done')
  expect(await has('✓')).toBe(true)
  await clock.advance(21_000)
  await write('docs', 'Check links', 'doing')
  await write('release', 'Publish', 'todo')
  expect(await has('release: Publish')).toBe(true)
  expect(await has('0/1')).toBe(true)
  expect(await has('1/2')).toBe(false)
})

test('lingerSeconds sets how long a finished list stays', { options: { lingerSeconds: 5 } }, async ($, on) => {
  const clock = mock.clock(on)
  engine(on)
  answerOk(on)
  const band = await mountBand($, 'terminal')

  await call($, { tool: 'TodoWrite', todos: todos(3, 3) })
  await clock.advance(4_000)
  expect(await has(band, '3/3')).toBe(true)
  await clock.advance(2_000)
  expect(await has(band, '3/3')).toBe(false)
})

test('a shorter lingerSeconds also ends the time a new item joins the finished list', { options: { lingerSeconds: 5 } }, async ($, on) => {
  const clock = mock.clock(on)
  engine(on)
  answerOk(on)
  const band = await mountBand($, 'terminal')

  await item($, 'release', 'Tag it', 'done')
  await clock.advance(6_000)
  await item($, 'docs', 'Check links', 'doing')
  await item($, 'release', 'Publish', 'todo')
  expect(await has(band, 'release: Publish')).toBe(true)
  expect(await has(band, '0/1')).toBe(true)
  expect(await has(band, '1/2')).toBe(false)
})

test('without settings a finished list stays 15 seconds and a new item joins it for as long', async ($, on) => {
  const clock = mock.clock(on)
  engine(on)
  answerOk(on)
  const band = await mountBand($, 'terminal')

  // This number is typed on purpose: the test falls when the default in plugin.json changes, and so asks for a CHANGELOG entry.
  await item($, 'release', 'Tag it', 'done')
  await clock.advance(14_999)
  expect(await has(band, '1/1')).toBe(true)
  await item($, 'release', 'Publish', 'todo')
  expect(await has(band, '1/2')).toBe(true)
  await item($, 'release', 'Publish', 'done')
  await clock.advance(15_000)
  expect(await has(band, '2/2')).toBe(false)
  await item($, 'release', 'Ship', 'todo')
  expect(await has(band, '0/1')).toBe(true)
})

test('a longer lingerSeconds keeps the finished list shown, also in a band drawn later', { options: { lingerSeconds: 30 } }, async ($, on) => {
  const clock = mock.clock(on)
  engine(on)
  answerOk(on)
  const band = await mountBand($, 'terminal')

  await call($, { tool: 'TodoWrite', todos: todos(3, 3) })
  await clock.advance(25_000)
  // The test kit does not draw a band again after the clock moved: a band mounted now is the one that tells.
  expect(await has(await mountBand($, 'terminal'), '3/3')).toBe(true)
  await clock.advance(5_000)
  expect(await has(band, '3/3')).toBe(false)
})

test('joinSeconds sets how long a new item still joins a finished list that is shown', { options: { lingerSeconds: 100, joinSeconds: 10 } }, async ($, on) => {
  const clock = mock.clock(on)
  engine(on)
  answerOk(on)
  const band = await mountBand($, 'terminal')

  await item($, 'release', 'Tag it', 'done')
  await clock.advance(5_000)
  await item($, 'release', 'Publish', 'todo')
  expect(await has(band, '1/2')).toBe(true)
  await item($, 'release', 'Publish', 'done')
  await clock.advance(11_000)
  // still shown (100 s), but no longer inside the 10 s to join
  expect(await has(band, '2/2')).toBe(true)
  await item($, 'release', 'Ship', 'todo')
  expect(await has(band, '0/1')).toBe(true)
  expect(await has(band, '2/3')).toBe(false)
})

test('another finished list stays as long as it is shown, however short the join time', { options: { lingerSeconds: 100, joinSeconds: 10 } }, async ($, on) => {
  const clock = mock.clock(on)
  engine(on)
  answerOk(on)
  const band = await mountBand($, 'terminal')

  await item($, 'release', 'Tag it', 'done')
  await clock.advance(30_000)
  await item($, 'docs', 'Check links', 'doing')
  expect(await has(band, '✓')).toBe(true)
  expect(await has(band, 'docs: Check links')).toBe(true)
})

test('lingerSeconds of 0 never shows a finished list, a running one stays', { options: { lingerSeconds: 0 } }, async ($, on) => {
  mock.clock(on)
  engine(on)
  answerOk(on)
  const band = await mountBand($, 'terminal')

  await call($, { tool: 'TodoWrite', todos: todos(3, 1) })
  expect(await has(band, '1/3')).toBe(true)
  await call($, { tool: 'TodoWrite', todos: todos(3, 3) })
  expect(await has(band, '3/3')).toBe(false)
  expect(await has(band, 'engine')).toBe(true)
})

test('the settings reach TaskCreate and TaskUpdate, the built-in todo tools', { options: { lingerSeconds: 60, joinSeconds: 60 } }, async ($, on) => {
  const clock = mock.clock(on)
  engine(on)
  let id = 0
  answering(on, e => ({ result: e.tool === 'TaskCreate' ? { task: { id: String(++id) } } : {}, text: 'ok' }))
  const band = await mountBand($, 'terminal')
  const create = (subject: string) => call($, { tool: 'TaskCreate', subject, description: '', activeForm: '' })

  await create('First')
  await call($, { tool: 'TaskUpdate', taskId: '1', status: 'completed' })
  // the timer of a finished list runs for lingerSeconds, not for the default
  await clock.advance(20_000)
  expect(await has(band, '1/1')).toBe(true)
  // a new task joins for joinSeconds, not for the default
  await create('Second')
  expect(await has(band, '1/2')).toBe(true)
  await call($, { tool: 'TaskUpdate', taskId: '2', status: 'completed' })
  await clock.advance(16_000)
  expect(await has(band, '2/2')).toBe(true)
})

// Calls of one turn reach the tools in the order Claude issues them, but they answer in any order, and the mod hears an answer when it
// comes. `holdBack` makes one call answer late: its `release` lets it go.
const callKey = (e: { list?: unknown; fields?: { task?: unknown; status?: unknown } }) => `${e.list}:${e.fields?.task ?? '(close)'}:${e.fields?.status}`
function holdBack(on: Parameters<typeof answerOk>[0], key: string) {
  let release = () => {}
  const gate = new Promise<void>(resolve => (release = resolve))
  answering(on, async e => {
    if (callKey(e as never) === key) await gate
    return { result: {}, text: 'ok' }
  })
  return release
}
const closeList = ($: TestEngine, list: string) => call($, { tool: WORK_STATE, list, fields: { status: 'done' } })

test('a list closed by a call that answers first stays closed when an earlier call of it answers later', async ($, on) => {
  const clock = mock.clock(on)
  engine(on)
  const release = holdBack(on, 'brief:B:done')
  await item($, 'brief', 'A', 'done')
  await item($, 'brief', 'B', 'doing')

  // B is finished first and the list closed second; the answer of the close comes first
  const finishing = item($, 'brief', 'B', 'done')
  await closeList($, 'brief')
  release()
  await finishing

  expect(await has(await mountBand($, 'terminal'), 'brief')).toBe(false)
  await clock.advance(16_000)
  expect(await has(await mountBand($, 'terminal'), 'brief')).toBe(false)
})

test('a task issued after a close stays when the answer of the close comes late, and the tasks before it go', async ($, on) => {
  mock.clock(on)
  engine(on)
  const release = holdBack(on, 'brief:(close):done')
  await item($, 'brief', 'A', 'done')
  await item($, 'brief', 'B', 'doing')

  // the list is closed first and C added second; the answer of C comes first
  const closing = closeList($, 'brief')
  await item($, 'brief', 'C', 'doing')
  release()
  await closing

  const band = await mountBand($, 'terminal')
  expect(await has(band, 'brief: C')).toBe(true)
  expect(await has(band, '0/1')).toBe(true)
})

test('two writes to one task count in the order they were issued, not in the order they answer', async ($, on) => {
  mock.clock(on)
  engine(on)
  const release = holdBack(on, 'brief:A:doing')
  await item($, 'brief', 'B', 'todo')

  // A is started first and finished second; the answer of the finish comes first
  const starting = item($, 'brief', 'A', 'doing')
  await item($, 'brief', 'A', 'done')
  release()
  await starting

  expect(await has(await mountBand($, 'terminal'), '1/2')).toBe(true)
})

test('a write that is let go does not restart the time a finished list stays', async ($, on) => {
  const clock = mock.clock(on)
  engine(on)
  const release = holdBack(on, 'brief:A:doing')

  // A is started first and finished second; the answer of the finish comes first, and the list is finished
  const starting = item($, 'brief', 'A', 'doing')
  await item($, 'brief', 'A', 'done')
  await clock.advance(10_000)
  // the start answers late and is let go: the 15 seconds of the list run on from the finish
  release()
  await starting
  await clock.advance(6_000)
  expect(await has(await mountBand($, 'terminal'), 'brief')).toBe(false)
})

// A write issued before the close of its list and answering after it is let go, as long as the line still knows the close.
const lateWriteAfterCloses = async ($: TestEngine, on: Parameters<typeof answerOk>[0], others: number) => {
  mock.clock(on)
  engine(on)
  const release = holdBack(on, 'old:X:done')
  const late = item($, 'old', 'X', 'done')
  await closeList($, 'old')
  for (let i = 0; i < others; i++) await closeList($, `other${i}`)
  release()
  await late
  return has(await mountBand($, 'terminal'), 'old')
}

test('the line knows the closes of the 20 newest lists', async ($, on) => {
  expect(await lateWriteAfterCloses($, on, 19)).toBe(false)
})

test('the close of a list that 20 newer closes have pushed out is forgotten', async ($, on) => {
  expect(await lateWriteAfterCloses($, on, 20)).toBe(true)
})

// The stop of the host, as it sends it: only the field the mod reads matters here.
const stop = ($: TestEngine, background_tasks?: unknown) => $.classic.Stop({ stop_hook_active: false, background_tasks } as never)
const task = (description: string, type = 'shell') => ({ type, description })
const background = (n: number) => Array.from({ length: n }, (_, i) => task(`Job ${i + 1}`))

for (const surface of surfaces) {
  test(`${surface}: running background tasks are a row each after a stop, under the lists, and an empty stop takes them away`, async ($, on) => {
    mock.clock(on)
    engine(on)
    stopBeneath(on)
    answerOk(on)
    const band = await mountBand($, surface)
    expect(await has(band, '↻')).toBe(false)

    // no list at all: one task is one row, description then kind
    await stop($, [task('Run the build', 'shell')])
    const rows = await bgRows(band)
    expect(rows).toHaveLength(1)
    expect(rows[0]!.text).toBe('↻Run the buildshell')
    expect(await band.find({ text: 'engine' })).toBeDefined()

    // three tasks: two rows, the second ends on +1
    await stop($, background(3))
    const two = await bgRows(band)
    expect(two).toHaveLength(2)
    expect(two[0]!.text).toBe('↻Job 1shell')
    expect(two[1]!.text).toBe('↻Job 2shell+1')
    expect(await has(band, 'Job 3')).toBe(false)

    // with a list: the list first, the rows below it
    await call($, { tool: 'TodoWrite', todos: [todo('Write tests', 'in_progress')] })
    const texts = (await band.findAll({ type: 'Text' })).map(t => t.text)
    expect(texts.indexOf('↻')).toBeGreaterThan(texts.indexOf('Write tests'))
    expect(texts.indexOf('↻')).toBeGreaterThan(-1)

    // the next stop says what runs now
    await stop($, background(1))
    expect(await bgRows(band)).toHaveLength(1)
    expect(await has(band, 'Job 2')).toBe(false)
    await stop($, [])
    expect(await has(band, '↻')).toBe(false)
    expect(await has(band, 'Write tests')).toBe(true)
  })
}

test('the glyph of a background row is drawn in the color inactive, the kind and +N dimmed, the description not', async ($, on) => {
  mock.clock(on)
  engine(on)
  stopBeneath(on)
  const band = await mountBand($, 'terminal')
  await stop($, background(3))
  const second = (await bgRows(band))[1]!
  expect(second.children[0]!.props.color).toBe('inactive')
  const text = async (t: string) => (await band.findAll({ type: 'Text', text: t }))[0]!
  expect((await text('Job 2')).props.dimColor).toBeFalsy()
  expect((await text('Job 2')).props.wrap).toBe('truncate')
  expect((await text('shell')).props.dimColor).toBe(true)
  expect((await text('+1')).props.dimColor).toBe(true)
  // the kind and +N keep their width
  expect(second.children.slice(2).map(c => c.props.flexShrink)).toEqual([0, 0])
})

test('a task without a description shows its kind in its place, in the normal color, and not the command', async ($, on) => {
  mock.clock(on)
  engine(on)
  stopBeneath(on)
  const band = await mountBand($, 'terminal')
  await stop($, [{ type: 'shell', command: 'sleep 90' }])
  const rows = await bgRows(band)
  expect(rows[0]!.text).toBe('↻shell')
  expect(rows[0]!.children).toHaveLength(2)
  expect((await band.find({ type: 'Text', text: 'shell' }))?.props.dimColor).toBeFalsy()
  expect(await has(band, 'sleep')).toBe(false)
})

test('a task whose description is its command shows its kind, and the command nowhere', async ($, on) => {
  mock.clock(on)
  engine(on)
  stopBeneath(on)
  const band = await mountBand($, 'terminal')
  await stop($, [{ type: 'shell', description: 'sleep 90', command: 'sleep 90' }])
  expect((await bgRows(band))[0]!.text).toBe('↻shell')
  expect(await has(band, 'sleep')).toBe(false)
})

test('a description that reads like the kind still shows both', async ($, on) => {
  mock.clock(on)
  engine(on)
  stopBeneath(on)
  const band = await mountBand($, 'terminal')
  await stop($, [task('shell', 'shell')])
  expect((await bgRows(band))[0]!.text).toBe('↻shellshell')
})

test('a stop without the field, or with something else, clears the rows, as does a list of broken entries', async ($, on) => {
  mock.clock(on)
  engine(on)
  stopBeneath(on)
  const band = await mountBand($, 'terminal')
  for (const odd of [undefined, 'running', [null, 5]]) {
    await stop($, background(1))
    expect(await has(band, 'Job 1')).toBe(true)
    await stop($, odd)
    expect(await has(band, '↻'), JSON.stringify(odd)).toBe(false)
  }
})

test('/task-line hides the background rows too, and shows them again', async ($, on) => {
  mock.clock(on)
  engine(on)
  stopBeneath(on)
  const band = await mountBand($, 'terminal')
  await stop($, background(1))
  await runCommand($, 'task-line')
  expect(await has(band, '↻')).toBe(false)
  await runCommand($, 'task-line')
  expect(await has(band, 'Job 1')).toBe(true)
})

test('the stop hook hands on what the hook beneath answered, unchanged', async ($, on) => {
  mock.clock(on)
  const answer = { stopReason: 'beneath' }
  on('classic.Stop', () => answer as never)
  const result = await stop($, background(1))
  expect(result).toEqual(answer)
})

test('a stop that arrives with the band not drawn yet is not lost', async ($, on) => {
  mock.clock(on)
  engine(on)
  stopBeneath(on)
  await stop($, background(3))
  const band = await mountBand($, 'terminal')
  expect(await has(band, 'Job 1')).toBe(true)
  expect(await has(band, '+1')).toBe(true)
})

// The rows from the start of a task: the call says what it answers, as `answer`.
const startSetup = async ($: TestEngine, on: Parameters<typeof answerOk>[0]) => {
  mock.clock(on)
  engine(on)
  stopBeneath(on)
  answering(on, e => e.answer ?? { result: {}, text: 'ok' })
  return mountBand($, 'terminal')
}
const startBash = (id: unknown, extra: object = {}) => ({ text: 'ok', result: { backgroundTaskId: id, ...extra } })
const startAgent = (id: unknown, status = 'async_launched') => ({ text: 'ok', result: { status, agentId: id } })
const startMonitor = (id: unknown, extra: object = {}) => ({ text: 'ok', result: { taskId: id, ...extra } })
const bash = ($: TestEngine, description: unknown, answer: object, extra: object = {}) =>
  call($, { tool: 'Bash', command: 'sleep 90', description, answer, ...extra })
const rowTexts = async (band: Awaited<ReturnType<typeof mountBand>>) => (await bgRows(band)).map(r => r.text)
// `on` for an event or a matcher the types of the kit do not name.
type AnyOn = (event: string, ...rest: unknown[]) => void
// Every value the mod writes into its state.
function writesOf(on: Parameters<typeof answerOk>[0]) {
  const writes: string[] = []
  ;(on as never as AnyOn)('state.set', (_: unknown, e: unknown, next: (e: unknown) => unknown) => {
    writes.push(JSON.stringify(e))
    return next(e)
  })
  return writes
}

test('a Bash call that answers with a background task is a row at once, check or not, asked for or not', async ($, on) => {
  const band = await startSetup($, on)
  await bash($, 'Wait a while', startBash('b1'))
  expect(await rowTexts(band)).toEqual(['↻Wait a whileshell'])
})

test('a subagent sent to the background and a monitor are rows at once', async ($, on) => {
  const band = await startSetup($, on)
  await call($, { tool: 'Agent', description: 'Count files', prompt: 'count', answer: startAgent('a1') })
  await call($, { tool: 'Monitor', description: 'Watch the log', command: 'tail -f log', answer: startMonitor('m1') })
  expect(await rowTexts(band)).toEqual(['↻Count filessubagent', '↻Watch the logmonitor'])
})

test('no row for a command or an agent in the foreground, without an id, refused or failed', async ($, on) => {
  const band = await startSetup($, on)
  await bash($, 'Foreground', { text: 'ok', result: { stdout: '' } })
  await bash($, 'No id', startBash(''))
  await bash($, 'Refused', { deny: 'no' })
  await bash($, 'Failed', { isError: true, ...startBash('b1') })
  await call($, { tool: 'Agent', description: 'Done', answer: startAgent('a1', 'completed') })
  await call($, { tool: 'Agent', description: 'No id', answer: startAgent(undefined) })
  await call($, { tool: 'Agent', description: 'Failed', answer: { isError: true, ...startAgent('a2') } })
  await call($, { tool: 'Monitor', description: 'No id', answer: startMonitor(5) })
  await call($, { tool: 'Monitor', description: 'Refused', answer: { deny: 'no' } })
  expect(await rowTexts(band)).toEqual([])
})

test('a task started after a stop with two tasks counts into the +N of the second row', async ($, on) => {
  const band = await startSetup($, on)
  await stop($, background(2))
  await bash($, 'Third', startBash('b3'))
  expect(await rowTexts(band)).toEqual(['↻Job 1shell', '↻Job 2shell+1'])
})

test('the next stop replaces what the starts added', async ($, on) => {
  const band = await startSetup($, on)
  await bash($, 'Wait a while', startBash('b1'))
  await stop($, [{ id: 'b1', type: 'shell', description: 'Wait a while' }])
  expect(await rowTexts(band)).toEqual(['↻Wait a whileshell'])
  await stop($, [])
  expect(await rowTexts(band)).toEqual([])
})

test('a task started without a description shows its kind in its place', async ($, on) => {
  const band = await startSetup($, on)
  await bash($, undefined, startBash('b1'))
  await call($, { tool: 'Agent', answer: startAgent('a1') })
  expect(await rowTexts(band)).toEqual(['↻shell', '↻subagent'])
})

test('the answer of a call that starts a task, or stops one, goes on unchanged', async ($, on) => {
  await startSetup($, on)
  for (const [tool, answer] of [
    ['Bash', startBash('b1')],
    ['Agent', startAgent('a1')],
    ['Monitor', startMonitor('m1')],
    ['TaskStop', { text: 'ok', result: { task_id: 'b1' } }],
  ] as const) {
    const result = await call($, { tool, command: 'sleep 90', answer })
    expect(result, tool).toEqual(expect.objectContaining(answer))
  }
})

test('a command given as the description of its own start is neither drawn nor kept', async ($, on) => {
  const writes = writesOf(on)
  const band = await startSetup($, on)
  const command = 'curl -H "Authorization: secret" host'
  await call($, { tool: 'Bash', command, description: command, answer: startBash('b1') })
  expect(await rowTexts(band)).toEqual(['↻shell'])
  expect(writes.join()).toContain('b1')
  expect(writes.join()).not.toContain('secret')
})

test('a task a subagent starts is a row at once, and its Bash calls still change neither red nor the lists', async ($, on) => {
  const band = await startSetup($, on)
  await call($, { tool: 'TodoWrite', todos: [todo('Write tests', 'in_progress')] })
  await call($, { tool: 'Bash', command: 'npm test', agentId: 'sub', answer: { result: {}, ...failedRun } })
  expect(await has(band, 'npm test failed')).toBe(false)
  await call($, { tool: 'Bash', command: 'npm test', answer: { result: {}, ...failedRun } })
  await call($, { tool: 'Bash', command: 'npm test', agentId: 'sub', answer: { result: {}, text: 'ok' } })
  expect(await has(band, 'npm test failed')).toBe(true)
  await bash($, 'Wait a while', startBash('b1'), { agentId: 'sub' })
  await call($, { tool: 'Agent', description: 'Count files', agentId: 'sub', answer: startAgent('a1') })
  await call($, { tool: 'Monitor', description: 'Watch the log', agentId: 'sub', answer: startMonitor('m1') })
  expect(await rowTexts(band)).toEqual(['↻Wait a whileshell', '↻Count filessubagent+1'])
  expect(await has(band, '0/1')).toBe(true)
})

test('the description of a start is made safe and cut like the one of a stop', async ($, on) => {
  const writes = writesOf(on)
  const band = await startSetup($, on)
  await bash($, 'a\u001b[31mb\nc\u202ed', startBash('b1'))
  await bash($, 'x'.repeat(300), startBash('b2'))
  const texts = await rowTexts(band)
  expect(texts[0]).toBe('↻ab cdshell')
  const state = writes.join()
  for (const raw of ['\\u001b', '\\n', '\u202e']) expect(state, JSON.stringify(raw)).not.toContain(raw)
  expect(state).toContain(`${'x'.repeat(199)}…`)
  expect(state).not.toContain('x'.repeat(200))
})

test('a task the host ends with its caller has no row, any other value than true leaves it one', async ($, on) => {
  const band = await startSetup($, on)
  await bash($, 'Ends', startBash('b1', { backgroundEndsWithFinalResponse: true }), { agentId: 'sub' })
  await call($, { tool: 'Monitor', description: 'Ends too', agentId: 'sub', answer: startMonitor('m1', { endsWithFinalResponse: true }) })
  expect(await rowTexts(band)).toEqual([])
  await bash($, 'Stays', startBash('b2', { backgroundEndsWithFinalResponse: false }))
  await bash($, 'Stays as well', startBash('b3', { backgroundEndsWithFinalResponse: 'true' }))
  await call($, { tool: 'Monitor', description: 'Stays too', answer: startMonitor('m2', { endsWithFinalResponse: 'true' }) })
  expect(await rowTexts(band)).toEqual(['↻Staysshell', '↻Stays as wellshell+1'])
})

test('a start with a known id replaces its row and does not add one', async ($, on) => {
  const band = await startSetup($, on)
  await bash($, 'First name', startBash('b1'))
  await bash($, 'Other', startBash('b2'))
  await bash($, 'Second name', startBash('b1'))
  expect(await rowTexts(band)).toEqual(['↻Second nameshell', '↻Othershell'])
})

// The rows until the end of a task: the host's notification on the queue, or `TaskStop`.
const endSetup = async ($: TestEngine, on: Parameters<typeof answerOk>[0]) => {
  mockSession(on)
  return startSetup($, on)
}
const running = (id: string, description: string, type = 'shell') => ({ id, type, description, status: 'running' })
const stopTask = ($: TestEngine, id: unknown, extra: object = {}) =>
  call($, { tool: 'TaskStop', task_id: id, answer: { text: 'ok', result: { task_id: id, command: 'sleep 90' } }, ...extra })

test('a notification with a status takes the row of its task, for every kind and word, without a stop', async ($, on) => {
  const band = await endSetup($, on)
  for (const type of ['shell', 'subagent', 'monitor']) {
    for (const status of ['completed', 'failed', 'killed', 'exploded']) {
      await stop($, [running('t1', 'Job', type)])
      expect(await rowTexts(band)).toHaveLength(1)
      await append($, endText('t1', status))
      expect(await rowTexts(band), `${type} ${status}`).toEqual([])
    }
  }
})

test('the end of one task takes that row only, the next one moves up and +N counts down', async ($, on) => {
  const band = await endSetup($, on)
  for (const n of [1, 2, 3, 4]) await bash($, `Job ${n}`, startBash(`b${n}`))
  await append($, endText('b4'))
  expect(await rowTexts(band)).toEqual(['↻Job 1shell', '↻Job 2shell+1'])
  await bash($, 'Job 4', startBash('b4'))
  await append($, endText('b1'))
  expect(await rowTexts(band)).toEqual(['↻Job 2shell', '↻Job 3shell+1'])
})

test('a task only a stop named goes with its notification too', async ($, on) => {
  const band = await endSetup($, on)
  await stop($, [running('b2dwzifl9', 'Sleep')])
  await append($, notifications.shellEnd)
  expect(await rowTexts(band)).toEqual([])
})

test('a notification of output leaves the row', async ($, on) => {
  const band = await endSetup($, on)
  await stop($, [running('bzcya10br', 'Watch', 'monitor')])
  await append($, notifications.monitorOutput)
  for (const event of ['<status>completed</status>', 'log: [Monitor expired after 30s'])
    await append($, notifications.monitorOutput.replace('<event>tick</event>', `<event>${event}</event>`))
  await append($, notifications.monitorOutput.replace('fg-monitor', '[Monitor expired after '))
  expect(await rowTexts(band)).toEqual(['↻Watchmonitor'])
})

test('other text on the queue changes nothing and is not kept', async ($, on) => {
  const writes = writesOf(on)
  const band = await endSetup($, on)
  await stop($, [running('b1', 'Watch')])
  const before = writes.length
  const report = `${notifications.agentReport}\n<task-id>b1</task-id>\n<status>completed</status>\n<summary>x</summary>`
  for (const text of ['my secret plan', `secret ${endText('b1')}`, report, '<task-notification>\n<status>completed</status>\n<summary>secret</summary>'])
    await append($, text)
  expect(await rowTexts(band)).toEqual(['↻Watchshell'])
  expect(writes.slice(before)).toEqual([])
})

test('a notification that comes twice, and one for an unknown id, change nothing', async ($, on) => {
  const band = await endSetup($, on)
  await stop($, [running('b1', 'One'), running('b2', 'Two')])
  await append($, endText('b1'))
  await append($, endText('b1'))
  await append($, endText('nobody', 'killed'))
  expect(await rowTexts(band)).toEqual(['↻Twoshell'])
})

test('the queue hands on what the hook beneath answered, also when writing the state fails', async ($, on) => {
  let isDenying = false
  let refused = 0
  const hook = on as never as AnyOn
  hook('state.set', (_: unknown, e: unknown, next: (e: unknown) => unknown) => {
    if (!isDenying) return next(e)
    refused++
    return { deny: 'no' }
  })
  // What the host answers beneath the mod, and what the mod logs about its own failure.
  const answers: unknown[] = []
  hook('session.append', { door: 'queue' }, async (_: unknown, e: unknown, next: (e: unknown) => Promise<object>) => {
    const answer = await next(e)
    answers.push(answer)
    return answer
  })
  const logs: string[] = []
  hook('ui.log', (_: unknown, e: unknown) => {
    logs.push(JSON.stringify(e))
    return { value: undefined }
  })
  const band = await endSetup($, on)
  await stop($, [running('b1', 'Job')])
  isDenying = true
  const result = await append($, endText('b1'))
  expect(refused).toBe(1)
  expect(result).toEqual(answers[0] as never)
  expect(logs.join()).toContain('queue failed')
  expect(await rowTexts(band)).toEqual(['↻Jobshell'])
})

test('TaskStop takes the row of the task it stopped, also when a subagent calls it, and hands its answer on', async ($, on) => {
  const band = await startSetup($, on)
  for (const type of ['shell', 'monitor', 'subagent']) {
    for (const extra of [{}, { agentId: 'sub' }]) {
      await stop($, [running('t1', 'Job', type)])
      const result = await stopTask($, 't1', extra)
      expect(await rowTexts(band), type).toEqual([])
      expect(result).toEqual(expect.objectContaining({ result: { task_id: 't1', command: 'sleep 90' } }))
    }
  }
})

test('TaskStop that was refused, failed or names no task leaves the row', async ($, on) => {
  const band = await startSetup($, on)
  await stop($, [running('t1', 'Job')])
  await stopTask($, 't1', { answer: { deny: 'no' } })
  await stopTask($, 't1', { answer: { isError: true, text: 'no', result: { task_id: 't1' } } })
  await stopTask($, 't1', { answer: { text: 'ok', result: {} } })
  expect(await rowTexts(band)).toEqual(['↻Jobshell'])
})

test('an expired or stopped monitor loses its row', async ($, on) => {
  const band = await endSetup($, on)
  for (const [id, text] of [
    ['bk1m033n7', notifications.monitorExpired],
    ['bgh5vefvg', notifications.monitorExpiredSilent],
    ['bstop1234', notifications.monitorStopped],
  ] as const) {
    await stop($, [running(id, 'Watch', 'monitor')])
    await append($, text)
    expect(await rowTexts(band), id).toEqual([])
  }
})

test('a subagent that waits for its shell loses its row, the shell keeps its own', async ($, on) => {
  const band = await endSetup($, on)
  await call($, { tool: 'Agent', description: 'Worker', answer: startAgent('a9f802ea2e3941d90') })
  await bash($, 'Its shell', startBash('s1'), { agentId: 'a9f802ea2e3941d90' })
  await append($, notifications.agentWaiting)
  expect(await rowTexts(band)).toEqual(['↻Its shellshell'])
  await append($, endText('s1'))
  expect(await rowTexts(band)).toEqual([])
})

// A subagent with a shell, a monitor and a subagent of its own, next to a shell of the main conversation.
const family = async ($: TestEngine) => {
  await call($, { tool: 'Agent', description: 'Worker', answer: startAgent('agent') })
  await bash($, 'Its shell', startBash('s1'), { agentId: 'agent' })
  await call($, { tool: 'Monitor', description: 'Its monitor', agentId: 'agent', answer: startMonitor('m1') })
  await call($, { tool: 'Agent', description: 'Its child', agentId: 'agent', answer: startAgent('child') })
  await bash($, 'Main shell', startBash('s2'))
}
const left = ['↻Its childsubagent', '↻Main shellshell']
const familyStop = () => [
  running('agent', 'Worker', 'subagent'),
  running('s1', 'Its shell'),
  running('m1', 'Its monitor', 'monitor'),
  running('child', 'Its child', 'subagent'),
  running('s2', 'Main shell'),
]
const endings = {
  notification: ($: TestEngine) => append($, endText('agent', 'killed')),
  TaskStop: ($: TestEngine) => stopTask($, 'agent'),
}

for (const [way, end] of Object.entries(endings)) {
  test(`a subagent stopped by ${way} takes its shell and monitor along, not its subagent or another shell`, async ($, on) => {
    // only the notification needs the session of the kit, which older versions lack
    const band = await (way === 'TaskStop' ? startSetup : endSetup)($, on)
    await family($)
    await end($)
    expect(await rowTexts(band)).toEqual(left)
  })

  test(`a subagent stopped by ${way} takes its tasks along after a stop, and after it reported that it waits`, async ($, on) => {
    const band = await endSetup($, on)
    await family($)
    await stop($, familyStop())
    await end($)
    expect(await rowTexts(band)).toEqual(left)
    await stop($, [])
    await family($)
    await append($, endText('agent'))
    // the host no longer lists the waiting subagent, its tasks stay
    await stop($, familyStop().slice(1))
    expect(await rowTexts(band)).toHaveLength(2)
    await end($)
    expect(await rowTexts(band)).toEqual(left)
  })
}

// A line whose exit code of 0 hides a failure, as behind a pipe: the host answers without the error flag (measured, Claude Code 2.1.358).
const marked = (mark: unknown, text = 'ok') => ({ result: { hiddenRunFailure: mark }, text })
const printed = (text: string) => ({ result: {}, text })

// The band with an open list, and `run`, whose second argument is what the tool answers.
const checkSetup = async ($: TestEngine, on: Parameters<typeof answerOk>[0]) => {
  mock.clock(on)
  engine(on)
  answering(on, e => e.answer ?? { result: {}, text: 'ok' })
  const band = await mountBand($, 'terminal')
  await call($, { tool: 'TodoWrite', todos: [todo('Write tests', 'in_progress'), todo('Ship it', 'pending')] })
  expect(await has(band, '0/2')).toBe(true)
  const run = (command: string, answer: object = printed('ok'), extra: object = {}) => call($, { tool: 'Bash', command, answer, ...extra })
  return { band, run }
}

for (const mark of ['tests', 'other']) {
  test(`a run the host marks with ${mark} turns the open list red and names the check`, async ($, on) => {
    const { band, run } = await checkSetup($, on)
    await run('pytest | tail -5', marked(mark))
    expect(await has(band, 'pytest failed')).toBe(true)
  })
}

test('a marked run does not take the red of its check away, an unmarked run with exit code 0 does', async ($, on) => {
  const { band, run } = await checkSetup($, on)
  await run('pytest', { result: {}, ...failedRun })
  await run('pytest | tail -5', marked('tests'))
  expect(await has(band, 'pytest failed')).toBe(true)
  await run('pytest | tail -5')
  expect(await has(band, '✕')).toBe(false)
})

test('a marked line with two checks says check failed, and one of them passing alone keeps the red', async ($, on) => {
  const { band, run } = await checkSetup($, on)
  await run('npm run build && npm test | tail -5', marked('tests'))
  expect(await has(band, 'check failed')).toBe(true)
  await run('npm test')
  expect(await has(band, 'check failed')).toBe(true)
})

test('a mark and the text change nothing without a check, from a subagent or for a background start, nor does an unknown mark', async ($, on) => {
  const { band, run } = await checkSetup($, on)
  const failure = '1 failed in 0.1s'
  for (const answer of [marked('tests'), printed(failure)]) {
    await run('cat old.log | tail -5', answer)
    await run('pytest | tail -5', answer, { agentId: 'a1' })
    await run('pytest | tail -5', answer, { run_in_background: true })
    await run('pytest | tail -5', { ...answer, result: { ...answer.result, backgroundTaskId: 'b1' } })
  }
  for (const odd of [1, true, '', 'Tests']) await run('pytest | tail -5', marked(odd))
  expect(await has(band, '✕')).toBe(false)
  expect(await has(band, '0/2')).toBe(true)
})

test('without a mark the last result in the output decides: red for a failure, and a pass takes it away', async ($, on) => {
  const { band, run } = await checkSetup($, on)
  await run('pytest | tail -5', printed('1 failed, 3 passed in 0.1s'))
  expect(await has(band, 'pytest failed')).toBe(true)
  await run('pytest | tail -5', printed('4 passed in 0.1s'))
  expect(await has(band, '✕')).toBe(false)
  await run('pytest -x | tail -5; pytest | tail -5', printed('1 failed in 0.1s\n4 passed in 0.1s'))
  expect(await has(band, '✕')).toBe(false)
})

test('a check behind a pipe whose timeout is missing is red, and a red that is there stays', async ($, on) => {
  const { band, run } = await checkSetup($, on)
  const missing = printed('(eval):1: command not found: timeout')
  await run('timeout 60 pytest | tail -5', missing)
  expect(await has(band, 'pytest failed')).toBe(true)
  await run('timeout 60 pytest | tail -5', missing)
  expect(await has(band, 'pytest failed')).toBe(true)
  await run('pytest | tail -5', printed('4 passed in 0.1s'))
  expect(await has(band, '✕')).toBe(false)
})

test('a check that timeout cuts off turns nothing red and takes no red away', async ($, on) => {
  const { band, run } = await checkSetup($, on)
  const cutOff = { result: {}, isError: true, text: 'Exit code 124' }
  await run('timeout 1 pytest', cutOff)
  expect(await has(band, '✕')).toBe(false)
  await run('pytest | tail -5', printed('1 failed in 0.1s'))
  await run('timeout 1 pytest | tail -5', printed(''))
  expect(await has(band, 'pytest failed')).toBe(true)
})

test('a mark stays a failure when the text ends with a pass', async ($, on) => {
  const { band, run } = await checkSetup($, on)
  await run('pytest | tail -5', marked('tests', '4 passed in 0.1s'))
  expect(await has(band, 'pytest failed')).toBe(true)
})

test('of a very long output, of which only the start arrives, nothing is read', async ($, on) => {
  const { band, run } = await checkSetup($, on)
  await run('pytest | tail -5000', printed('<persisted-output>\n1 failed in 0.1s'))
  expect(await has(band, '✕')).toBe(false)
  expect(await has(band, '0/2')).toBe(true)
})

test('a line that ends with its only check answers for itself: a failure in its output is not read', async ($, on) => {
  const { band, run } = await checkSetup($, on)
  await run('cd app && pytest', printed('1 failed in 0.1s'))
  expect(await has(band, '✕')).toBe(false)
  expect(await has(band, '0/2')).toBe(true)
})

const twoRuns = (between: string) => `pytest | tail -1; ${between} pytest | tail -1`
const FAILED_THEN_PASSED = '1 failed in 0.1s\n4 passed in 0.1s'
const PASSED_THEN_FAILED = '4 passed in 0.1s\n1 failed in 0.1s'

test('checks that run side by side have no order: any failure counts', async ($, on) => {
  const { band, run } = await checkSetup($, on)
  await run(twoRuns(''), printed(FAILED_THEN_PASSED))
  expect(await has(band, '✕')).toBe(false)
  await run('(pytest a | tail -1) & (pytest b | tail -1) & wait', printed(FAILED_THEN_PASSED))
  expect(await has(band, 'pytest failed')).toBe(true)
})

test('after a change to the files the last run counts, also against the mark of the host', async ($, on) => {
  const { band, run } = await checkSetup($, on)
  await run('pytest', { result: {}, ...failedRun })
  const changes = [
    'cp a.py b.py;',
    'mv a.py b.py;',
    'patch -p1 < fix.diff;',
    "sed -i '' s/a/b/ x.py;",
    'sed --in-place s/a/b/ x.py;',
    'python fix.py;',
    'python3 fix.py;',
    'FOO=1 node fix.js;',
    './bin/perl fix.pl;',
    'ruby fix.rb;',
    ...['checkout', 'restore', 'reset', 'stash', 'apply', 'revert', 'switch'].map(word => `git ${word} x;`),
  ]
  for (const change of changes) {
    await run(twoRuns(change), marked('tests', FAILED_THEN_PASSED))
    expect(await has(band, '✕'), change).toBe(false)
    await run(twoRuns(change), marked('tests', PASSED_THEN_FAILED))
    expect(await has(band, 'pytest failed'), change).toBe(true)
  }
})

test('a command that changes no file between two runs leaves the mark of the host standing', async ($, on) => {
  const { band, run } = await checkSetup($, on)
  for (const between of ['sed -n 1p x.py;', 'echo again;', 'git status;', 'python3 -m pytest --version;']) {
    await run(twoRuns(between), marked('tests', FAILED_THEN_PASSED))
    expect(await has(band, '✕'), between).toBe(true)
    await run('pytest')
  }
  // a change after the last run says nothing about the two of them
  await run(`${twoRuns('')}; cp a.py b.py`, marked('tests', FAILED_THEN_PASSED))
  expect(await has(band, 'pytest failed')).toBe(true)
})

// What the tool answers for a line that ran and exited with 1, printing `text`.
const broken = (text: string) => ({ result: {}, isError: true, text: `Exit code 1\n${text}` })

test('an exit error behind a passed check is not decidable: no new red, and a red that is there stays', async ($, on) => {
  const { band, run } = await checkSetup($, on)
  await run('npm test && ./deploy', broken('4 passed in 0.1s\nboom'))
  expect(await has(band, '✕')).toBe(false)
  await run('npm test', broken('boom'))
  expect(await has(band, 'npm test failed')).toBe(true)
  await run('npm test && ./deploy', broken('4 passed in 0.1s\nboom'))
  expect(await has(band, 'npm test failed')).toBe(true)
  await run("npm test | tail -1; sed -i '' s/a/b/ x.js; npm test && ./deploy", broken('1 failed in 0.1s\n4 passed in 0.1s'))
  expect(await has(band, 'npm test failed')).toBe(true)
  await run('npm test')
  expect(await has(band, '✕')).toBe(false)
})

test('after a check behind another command, an exit error is a failure where the output shows none or a failed one', async ($, on) => {
  const { band, run } = await checkSetup($, on)
  await run('npm test && ./deploy', broken('1 failed in 0.1s'))
  expect(await has(band, 'npm test failed')).toBe(true)
  await run('npm test')
  await run('npm test && ./deploy', broken('boom'))
  expect(await has(band, 'npm test failed')).toBe(true)
  await run('npm test')
  await run('cd app && npm test', broken('4 passed in 0.1s'))
  expect(await has(band, 'npm test failed')).toBe(true)
})

test('with two checks in a line a pass in the output does not say which of them an exit code belongs to', async ($, on) => {
  const { band, run } = await checkSetup($, on)
  await run('npm test && npm run build', { result: {}, isError: true, text: 'Exit code 1\n4 passed in 0.1s\nerror during build' })
  expect(await has(band, 'check failed')).toBe(true)
})

// Two or three lists, made in this order: the newest is the one written last. `rows` reads what each drawn row says.
const listsSetup = async ($: TestEngine, on: Parameters<typeof answerOk>[0]) => {
  mock.clock(on)
  engine(on)
  const answers: (() => void)[] = []
  answering(on, async e => {
    if (e.tool === 'AskUserQuestion') await new Promise<void>(resolve => answers.push(resolve))
    return { result: {}, ...(e.tool === 'Bash' ? failedRun : { text: 'ok' }) }
  })
  const band = await mountBand($, 'terminal')
  const write = (list: string, task: string, status: string) => item($, list, task, status)
  const ask = async () => {
    const asked = call($, { tool: 'AskUserQuestion', questions: [] })
    await Promise.resolve()
    return async () => {
      answers.shift()?.()
      await asked
    }
  }
  const rows = async () => (await band.findAll({ type: 'Box' })).filter(b => String(b.props.key ?? '').startsWith('row:')).map(b => b.text)
  return { band, write, ask, rows }
}

test('a question colours the open list, not a newer finished one', async ($, on) => {
  const { write, ask, rows } = await listsSetup($, on)
  await write('old', 'Build', 'doing')
  await write('new', 'Ship', 'done')
  const answer = await ask()
  const [old, finished] = await rows()
  expect(old).toContain('needs you')
  expect(finished).toContain('Done')
  expect(finished).not.toContain('needs you')
  await answer()
  expect((await rows()).join()).not.toContain('needs you')
})

test('a failed check colours the open list, and a question beats it', async ($, on) => {
  const { write, ask, rows } = await listsSetup($, on)
  await write('old', 'Build', 'doing')
  await write('new', 'Ship', 'done')
  await call($, { tool: 'Bash', command: 'npm test' })
  expect((await rows())[0]).toContain('npm test failed')
  expect((await rows())[1]).not.toContain('failed')
  const answer = await ask()
  expect((await rows())[0]).toContain('needs you')
  expect((await rows()).join()).not.toContain('failed')
  await answer()
  expect((await rows())[0]).toContain('npm test failed')
})

test('of two open lists only the newer one turns red or yellow', async ($, on) => {
  const { write, ask, rows } = await listsSetup($, on)
  await write('old', 'Build', 'doing')
  await write('new', 'Ship', 'doing')
  await call($, { tool: 'Bash', command: 'npm test' })
  expect((await rows())[0]).not.toContain('failed')
  expect((await rows())[1]).toContain('npm test failed')
  const answer = await ask()
  expect((await rows())[0]).not.toContain('needs you')
  expect((await rows())[1]).toContain('needs you')
  await answer()
  expect((await rows())[0]).not.toContain('failed')
  expect((await rows())[1]).toContain('npm test failed')
})

test('open lists are shown before finished ones, which take the places that are left, in the order of their last change', async ($, on) => {
  const { write, rows } = await listsSetup($, on)
  const names = async () => (await rows()).map(text => /(alpha|beta|gamma|delta)/.exec(text)?.[0] ?? 'Done')
  await write('alpha', 'One', 'doing')
  await write('beta', 'Two', 'doing')
  await write('gamma', 'Three', 'done')
  expect(await names()).toEqual(['alpha', 'beta'])
  await write('beta', 'Two', 'done')
  // one open list: it and the newest finished one
  expect(await rows()).toHaveLength(2)
  expect((await rows())[0]).toContain('alpha: One')
  expect((await rows())[1]).toContain('Done')
})

test('with an open list behind two newer finished ones, the band shows it and the newest finished one', async ($, on) => {
  const { write, ask, rows } = await listsSetup($, on)
  await write('old', 'Build', 'doing')
  await write('mid', 'Check', 'done')
  await write('new', 'Ship', 'done')
  await write('new', 'Publish', 'done')
  await ask()
  const shown = await rows()
  expect(shown).toHaveLength(2)
  expect(shown[0]).toContain('old: Build')
  expect(shown[0]).toContain('needs you')
  expect(shown[1]).toContain('2/2')
})

test('with every list finished nothing waits and nothing is red', async ($, on) => {
  const { band, write, ask, rows } = await listsSetup($, on)
  await write('old', 'Build', 'done')
  await write('new', 'Ship', 'done')
  await call($, { tool: 'Bash', command: 'npm test' })
  await ask()
  expect(await rows()).toHaveLength(2)
  for (const text of ['needs you', 'failed', '✕', '?']) expect(await has(band, text), text).toBe(false)
})

// Two calls of one message that the mod hears at the same time. A list with an open task has to stay, however their steps interleave.
for (const [way, second] of Object.entries({
  'another task is opened again': { tool: 'TaskUpdate', taskId: '1', status: 'in_progress' },
  'a task is added': { tool: 'TaskCreate', subject: 'Third', description: '', activeForm: '' },
})) {
  for (const order of ['at once', 'one after the other']) {
    test(`a list stays when its last task is finished and ${way}, ${order}`, async ($, on) => {
      const clock = mock.clock(on)
      engine(on)
      let id = 0
      answering(on, e => ({ result: e.tool === 'TaskCreate' ? { task: { id: String(++id) } } : {}, text: 'ok' }))
      const band = await mountBand($, 'terminal')
      const create = (subject: string) => call($, { tool: 'TaskCreate', subject, description: '', activeForm: '' })
      await create('First')
      await create('Second')
      await call($, { tool: 'TaskUpdate', taskId: '1', status: 'completed' })
      const finish = () => call($, { tool: 'TaskUpdate', taskId: '2', status: 'completed' })
      const other = () => call($, second)
      if (order === 'at once') await Promise.all([finish(), other()])
      else {
        await finish()
        await other()
      }
      await clock.advance(16_000)
      expect(await has(await mountBand($, 'terminal'), /\d\/\d/)).toBe(true)
      expect(await has(band, '✓')).toBe(false)
    })
  }
}

// The host's task list as `TaskList` answers it (measured, Claude Code 2.1.358): every task it keeps, finished ones too, no deleted ones.
const hostTask = (id: number, status: string) => ({ id: String(id), subject: `Task ${id}`, status, blockedBy: [] })
type HostTask = ReturnType<typeof hostTask>

// A host that keeps `tasks`: TaskCreate and TaskUpdate change them, TaskList answers them and counts its calls.
// With `gate`, TaskList answers only once it resolves, with the tasks as they were when it was called.
const hostSetup = async ($: TestEngine, on: Parameters<typeof answerOk>[0], tasks: HostTask[], gate?: Promise<void>) => {
  const clock = mock.clock(on)
  engine(on)
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  const calls = { list: 0 }
  answering(on, async e => {
    if (e.tool === 'TaskList') {
      calls.list++
      const listed = tasks.map(task => ({ ...task }))
      await gate
      return { result: { tasks: listed }, text: 'ok' }
    }
    if (e.tool === 'TaskCreate') {
      const task = hostTask(tasks.length + 1, 'pending')
      tasks.push(task)
      return { result: { task: { id: task.id } }, text: 'ok' }
    }
    const task = tasks.find(t => t.id === String(e.taskId))
    if (task && e.status === 'deleted') tasks.splice(tasks.indexOf(task), 1)
    else if (task) task.status = String(e.status)
    return { result: { success: true }, text: 'ok' }
  })
  const band = await mountBand($, 'terminal')
  const start = () => $.session.start({ cwd: '/work', surface: 'terminal', isInteractive: true })
  const create = () => call($, { tool: 'TaskCreate', subject: `Task ${tasks.length + 1}`, description: '', activeForm: '' })
  const update = (id: number, status: string) => call($, { tool: 'TaskUpdate', taskId: String(id), status })
  return { band, clock, calls, start, create, update }
}
const resumed = () => [hostTask(1, 'completed'), hostTask(2, 'in_progress'), hostTask(3, 'pending')]

test('a resumed session shows the task list of the host at its start, and asks for it once', async ($, on) => {
  const { band, calls, start, create, update } = await hostSetup($, on, resumed())
  await start()
  expect(await has(band, '1/3')).toBe(true)
  expect(await has(band, 'Task 2')).toBe(true)
  await update(2, 'completed')
  await create()
  expect(await has(band, '2/4')).toBe(true)
  await start()
  expect(calls.list).toBe(1)
})

for (const [kind, tasks] of [
  ['every task finished', [hostTask(1, 'completed')]],
  ['no task', []],
] as const) {
  test(`at a start with ${kind} there is no line`, async ($, on) => {
    const { band, start } = await hostSetup($, on, [...tasks])
    await start()
    expect(await has(band, /\d\/\d/)).toBe(false)
    expect(await has(band, 'engine')).toBe(true)
  })
}

test('a host without the task tools, which throws for TaskList, gets no line and no error', async ($, on) => {
  mock.clock(on)
  engine(on)
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  answering(on, e => {
    if (e.tool === 'TaskList') throw new Error('No such tool: TaskList')
    return { result: {}, text: 'ok' }
  })
  const band = await mountBand($, 'terminal')
  const started = await $.session.start({ cwd: '/work', surface: 'terminal', isInteractive: true })
  expect(started).toEqual({ cwd: '/work' })
  expect(await has(band, /\d\/\d/)).toBe(false)
  await call($, { tool: 'TaskCreate', subject: 'First', description: '', activeForm: '' })
  expect(await has(band, '0/1')).toBe(true)
})

test('without a start, as after /resume, the first TaskUpdate shows the whole list with the new status', async ($, on) => {
  const { band, calls, update } = await hostSetup($, on, resumed())
  await update(2, 'completed')
  expect(await has(band, '2/3')).toBe(true)
  await update(3, 'in_progress')
  expect(calls.list).toBe(1)
})

test('without a start, a first change that deletes a task shows the rest of the list', async ($, on) => {
  const { band, calls, update } = await hostSetup($, on, resumed())
  await update(3, 'deleted')
  expect(await has(band, '1/2')).toBe(true)
  expect(await has(band, 'Task 2')).toBe(true)
  expect(calls.list).toBe(1)
})

test('without a start, a deletion that leaves only finished tasks shows no line', async ($, on) => {
  const { band, update } = await hostSetup($, on, [hostTask(1, 'completed'), hostTask(2, 'pending')])
  await update(2, 'deleted')
  expect(await has(band, /\d\/\d/)).toBe(false)
})

test('without a start, the first TaskCreate counts the open tasks that were there before', async ($, on) => {
  const { band, create } = await hostSetup($, on, resumed())
  await create()
  expect(await has(band, '1/4')).toBe(true)
})

test('two TaskCreate at once after /resume add no task twice', async ($, on) => {
  const { band, calls, create } = await hostSetup($, on, resumed())
  await Promise.all([create(), create()])
  expect(await has(band, '1/5')).toBe(true)
  expect(calls.list).toBe(1)
})

test('when all earlier tasks are finished, a new task starts a new list', async ($, on) => {
  const { band, create } = await hostSetup($, on, [hostTask(1, 'completed')])
  await create()
  expect(await has(band, '0/1')).toBe(true)
})

test('in a new session everything is as before, and TaskList is asked once', async ($, on) => {
  const { band, calls, start, create, update } = await hostSetup($, on, [])
  await start()
  await create()
  await create()
  await update(1, 'completed')
  expect(await has(band, '1/2')).toBe(true)
  expect(calls.list).toBe(1)
})

test('a TaskUpdate of a task the line does not know asks the host again', async ($, on) => {
  const tasks: HostTask[] = []
  const { band, calls, start, create, update } = await hostSetup($, on, tasks)
  await start()
  await create()
  // a task the line has not heard of, as one that a subagent added
  tasks.push(hostTask(2, 'pending'))
  await update(2, 'in_progress')
  expect(await has(band, '0/2')).toBe(true)
  expect(await has(band, 'Task 2')).toBe(true)
  expect(calls.list).toBe(2)
})

test('a subagent that changes a task does not make the line ask', async ($, on) => {
  const { band, calls } = await hostSetup($, on, resumed())
  await call($, { tool: 'TaskUpdate', taskId: '2', status: 'completed', agentId: 'a1' })
  expect(calls.list).toBe(0)
  expect(await has(band, /\d\/\d/)).toBe(false)
})

test('a TaskList that throws at the first TaskCreate does not lose that task', async ($, on) => {
  mock.clock(on)
  engine(on)
  answering(on, e => {
    if (e.tool === 'TaskList') throw new Error('No such tool: TaskList')
    return { result: {}, text: 'ok' }
  })
  const band = await mountBand($, 'terminal')
  await call($, { tool: 'TaskCreate', subject: 'First', description: '', activeForm: '' })
  expect(await has(band, '0/1')).toBe(true)
})

// A subagent Claude continues with `SendMessage` raises `agent.spawn` with `resume` and the id and description of its first start
// (measured, Claude Code 2.1.358). The host answers at once with that id.
const spawnSetup = async ($: TestEngine, on: Parameters<typeof answerOk>[0], answer: object = { model: 'sonnet', agentId: 'a1' }) => {
  // registered before the first call on `$`, as the kit wants it
  ;(on as never as AnyOn)('agent.spawn', () => answer)
  const band = await startSetup($, on)
  // `resume` and `background` are set by the host, so the input type of a plugin's own spawn has neither
  const agents = $.agent as never as { spawn: (input: object) => Promise<unknown> }
  const spawn = (extra: object = {}) =>
    agents.spawn({
      prompt: 'secret words',
      description: 'Count files',
      background: true,
      resume: { agentId: 'a1' },
      ...extra,
    })
  return { band, spawn }
}

test('a continued subagent is a row at once, until its end, and the answer beneath goes up unchanged', async ($, on) => {
  // only the end of the task needs the session of the kit, which older versions lack
  mockSession(on)
  const writes = writesOf(on)
  const { band, spawn } = await spawnSetup($, on)
  expect(await spawn()).toEqual({ model: 'sonnet', agentId: 'a1' })
  expect(await rowTexts(band)).toEqual(['↻Count filessubagent'])
  expect(writes.join()).not.toContain('secret')
  await append($, endText('a1'))
  expect(await rowTexts(band)).toEqual([])
})

for (const [kind, extra] of [
  ['a new subagent', { resume: undefined }],
  ['a subagent in the foreground', { background: false }],
  ['a teammate', { isTeammate: true }],
  ['an agent of a workflow', { workflow: { runId: 'wf_1', agentIndex: 1 } }],
] as const) {
  test(`${kind} adds no row at agent.spawn`, async ($, on) => {
    const { band, spawn } = await spawnSetup($, on)
    await spawn(extra)
    expect(await rowTexts(band)).toEqual([])
  })
}

test('a refused agent.spawn adds no row', async ($, on) => {
  const { band, spawn } = await spawnSetup($, on, { deny: 'no' })
  expect(await spawn()).toEqual({ deny: 'no' })
  expect(await rowTexts(band)).toEqual([])
})

test('after a change, a pass of another check does not replace the failed run before it', async ($, on) => {
  const { band, run } = await checkSetup($, on)
  await run('pytest | tail -1; python x.py; ruff check . | tail -1', marked('tests', '1 failed in 0.1s\nAll checks passed!'))
  expect(await has(band, 'check failed')).toBe(true)
})

test('after a change, the last result counts once every check that ran before it ran again', async ($, on) => {
  const { band, run } = await checkSetup($, on)
  const again = 'pytest | tail -1; ruff check . | tail -1; python x.py; ruff check . | tail -1'
  await run(again, marked('tests', FAILED_THEN_PASSED))
  expect(await has(band, 'check failed')).toBe(true)
  await run('pytest')
  await run('ruff check .')
  await run(`${again}; pytest | tail -1`, marked('tests', FAILED_THEN_PASSED))
  expect(await has(band, '✕')).toBe(false)
})

// TaskList can be slow, for a hook of another mod or of the settings on it. `slow` is a host whose answer waits for `release`.
const slowSetup = async ($: TestEngine, on: Parameters<typeof answerOk>[0], tasks: HostTask[]) => {
  let release = () => {}
  const gate = new Promise<void>(resolve => (release = resolve))
  const host = await hostSetup($, on, tasks, gate)
  return { ...host, release }
}

test('a TaskCreate that comes while the first one waits for TaskList is not lost', async ($, on) => {
  const { band, clock, calls, create, release } = await slowSetup($, on, resumed())
  const first = create()
  await clock.advance(0)
  const second = create()
  await clock.advance(0)
  release()
  await Promise.all([first, second])
  expect(await has(band, '1/5')).toBe(true)
  expect(calls.list).toBe(1)
})

test('a TaskUpdate that comes while the first one waits for TaskList is not lost', async ($, on) => {
  const { band, clock, calls, update, release } = await slowSetup($, on, resumed())
  const first = update(2, 'completed')
  await clock.advance(0)
  const second = update(3, 'in_progress')
  await clock.advance(0)
  release()
  await Promise.all([first, second])
  expect(await has(band, '2/3')).toBe(true)
  expect(await has(band, 'Task 3')).toBe(true)
  expect(calls.list).toBe(1)
})

test('a TaskCreate that comes while the start waits for TaskList is not lost', async ($, on) => {
  const { band, clock, calls, start, create, release } = await slowSetup($, on, resumed())
  const started = start()
  await clock.advance(0)
  const created = create()
  await clock.advance(0)
  release()
  await Promise.all([started, created])
  expect(await has(band, '1/4')).toBe(true)
  expect(calls.list).toBe(1)
})

test('a change by TodoWrite waits for the takeover that runs, and comes after it', async ($, on) => {
  const { band, clock, start, release } = await slowSetup($, on, resumed())
  const started = start()
  await clock.advance(0)
  const written = call($, { tool: 'TodoWrite', todos: [todo('Newer', 'in_progress')] })
  await clock.advance(0)
  release()
  await Promise.all([started, written])
  expect(await has(band, '0/1')).toBe(true)
  expect(await has(band, 'Newer')).toBe(true)
})

test('a TaskList that does not answer holds a call for 2 seconds and no longer, and its late answer is dropped', async ($, on) => {
  const { band, clock, create, release } = await slowSetup($, on, resumed())
  let isAnswered = false
  const first = create().then(() => (isAnswered = true))
  await clock.advance(1_999)
  expect(isAnswered).toBe(false)
  await clock.advance(1)
  await first
  expect(await has(band, '0/1')).toBe(true)
  await create()
  expect(await has(band, '0/2')).toBe(true)
  release()
  await clock.advance(0)
  expect(await has(band, '0/2')).toBe(true)
})

test('a TaskUpdate of a task the host does not list leaves the lines tasks as they are', async ($, on) => {
  const tasks = [hostTask(1, 'pending')]
  const { band, start, update } = await hostSetup($, on, tasks)
  await start()
  await call($, { tool: 'TodoWrite', todos: [todo('Mine', 'in_progress')] })
  await update(9, 'completed')
  expect(await has(band, 'Mine')).toBe(true)
  expect(await has(band, '0/1')).toBe(true)
})

test(
  'a TaskUpdate that finishes the last task after /resume shows the finished list, whatever the join time',
  { options: { joinSeconds: 0 } },
  async ($, on) => {
    const { band, update } = await hostSetup($, on, [hostTask(1, 'completed'), hostTask(2, 'in_progress')])
    await update(2, 'completed')
    expect(await has(band, '2/2')).toBe(true)
  },
)
