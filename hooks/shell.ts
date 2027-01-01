// Reading a command line as a shell does, and finding the checks (tests, builds, linters) in it.

import { KEYWORDS, isAssignment, runOf } from './flow'
import type { Call, Command, Token } from './flow'

// Commands that test or build: a failing one turns the line red, other failing commands (a grep with no match) do not. The README
// (Failing checks) lists them: keep both in step. The name must end there: `cat pytest.ini`, `ls tsc/` and `make-dist` name a file or
// another command.
// Tools that are a check by their name alone, and that a package manager can start by it (`npx vitest`, `yarn eslint`).
const TOOLS = ['pytest', 'jest', 'vitest', 'mocha', 'tsc', 'eslint', 'ruff', 'mypy', 'pyright', 'rspec', 'phpunit', 'staticcheck']
// Programs that are a check with one of these words only.
const TOOL_WORDS = [
  String.raw`playwright\s+test`,
  String.raw`biome\s+(?:check|ci|lint)`,
  String.raw`swift\s+(?:test|build)`,
  String.raw`node\s+--test`,
  String.raw`prettier\s+--check`,
  String.raw`(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?(?:test|build|lint|typecheck|check)`,
  String.raw`(?:just|task)\s+(?:test|build|check|lint)`,
  String.raw`deno\s+(?:test|check|lint)`,
  String.raw`cargo\s+(?:test|build|check|clippy)`,
  String.raw`go\s+(?:test|build|vet)`,
  String.raw`dotnet\s+(?:test|build)`,
  String.raw`claude\s+plugin\s+(?:test|validate)`,
  String.raw`python3?\s+-m\s+(?:pytest|unittest|mypy|ruff)`,
]
const CHECK = new RegExp(`^(?:${[...TOOLS, ...TOOL_WORDS].join('|')})(?![\\w./-])`, 'i')
// What a package manager can be asked to start, and the words that ask it to.
const STARTABLE = new Set([...TOOLS, 'playwright', 'biome', 'prettier'])
const STARTERS = new Set(['npm', 'pnpm', 'yarn', 'bun', 'npx', 'bunx', 'go'])
const START_WORDS = new Set(['exec', 'x', 'dlx', 'tool'])

// Words that come before the command they start: a shell keyword, an environment assignment, a runner such as `uv run`.
const BEFORE = new Set([...KEYWORDS, 'sudo', 'nice', 'nohup', 'command', 'exec', 'env'])

// The body of a here document is text, not commands: cut from the line after the opener to its terminator, and keep the rest of the
// opener's own line (`cat <<EOF > f && npm test` still runs the test). A scan, not one regular expression: a pattern that backtracks
// over the delimiter and then scans on for every opener costs time with the square of the length (64 KB of `<<aaa…` took 2 s). The
// lines that can end a here document are listed once, with their places, and every delimiter walks its own list forward, so the cost
// stays in step with the length however many openers there are. An opener without a terminator, a here-string (`<<<`) and a line
// break missing after the opener leave the text as it is.
function terminatorsOf(text: string): Map<string, number[]> {
  const places = new Map<string, number[]>()
  for (let start = 0; start <= text.length;) {
    const next = text.indexOf('\n', start)
    const last = next === -1 ? text.length : next
    const name = text.slice(start, last).trim()
    if (/^\w+$/.test(name)) {
      const list = places.get(name)
      if (list) list.push(start, last)
      else places.set(name, [start, last])
    }
    if (next === -1) break
    start = next + 1
  }
  return places
}

function withoutHeredocs(line: string): string {
  const opener = /<<-?[ \t]*(['"]?)(\w+)\1/g
  const walked = new Map<string, number>()
  let places: Map<string, number[]> | null = null
  let out = ''
  let from = 0
  for (let found = opener.exec(line); found !== null; found = opener.exec(line)) {
    const end = found.index + found[0].length
    const lineEnd = line.indexOf('\n', end)
    // No line break after this opener means none after any later one.
    if (lineEnd === -1) break
    if (found.index > 0 && line[found.index - 1] === '<') continue
    places ??= terminatorsOf(line)
    const delimiter = found[2]!
    const list = places.get(delimiter)
    if (!list) continue
    let at = walked.get(delimiter) ?? 0
    while (at < list.length && list[at]! <= lineEnd) at += 2
    walked.set(delimiter, at)
    if (at >= list.length) continue
    const stop = list[at + 1]!
    out += line.slice(from, found.index) + line.slice(end, lineEnd)
    from = stop
    opener.lastIndex = stop
  }
  return out + line.slice(from)
}

// The words of a command line as a shell reads them: quotes group a word and hide separators, an unquoted `;`, `|`, `&`, `(`, `)`,
// a backtick or a line break ends a command, a backslash before a line break joins the lines, and the body of a here document is no command.
// A redirection (`2>&1`, `> log`, `&> log`, `< in`) and what it names are no words of the command. `isParallel` says that a single `&`
// lets commands run side by side, or one in the background of the line.
function readLine(line: string): { tokens: Token[]; isParallel: boolean } {
  const text = withoutHeredocs(line)
  const tokens: Token[] = []
  let words: string[] = []
  let word = ''
  let started = false
  // The next word is what a redirection names.
  let isTarget = false
  let quote = ''
  const endWord = () => {
    if (!started) return
    if (!isTarget) words.push(word)
    isTarget = false
    word = ''
    started = false
  }
  const endCommand = () => {
    endWord()
    isTarget = false
    if (words.length > 0) tokens.push({ words })
    words = []
  }
  for (let i = 0; i < text.length; i++) {
    const char = text[i]!
    if (quote) {
      if (char === quote) quote = ''
      else if (char === '\\' && quote === '"' && i + 1 < text.length) word += text[++i]
      else word += char
    } else if (char === '"' || char === "'") {
      quote = char
      started = true
    } else if (char === '\\' && text[i + 1] === '\n') {
      i++
    } else if (char === '\\' && i + 1 < text.length) {
      word += text[++i]
      started = true
    } else if (char === ' ' || char === '\t') endWord()
    // not `>(` and `<(`, which start a command of their own
    else if ((char === '>' || char === '<') && text[i + 1] !== '(') {
      // a number right before the sign names the file descriptor and is no word
      if (/^\d*$/.test(word)) {
        word = ''
        started = false
      } else endWord()
      while ('<>&|'.includes(text[i + 1] ?? ' ')) i++
      isTarget = true
    } else if (char === '&' && text[i + 1] === '>') {
      // the start of `&>`: the `>` is read next
    } else if ('\n;|&()`'.includes(char)) {
      // `&&` and `|&` are no single `&`
      const isSingle = char === '&' && text[i + 1] !== '&' && !'&|'.includes(text[i - 1] ?? ' ')
      endCommand()
      tokens.push({ op: char === '&' && !isSingle ? '&&' : char })
    } else {
      word += char
      started = true
    }
  }
  endCommand()
  return { tokens, isParallel: tokens.some(({ op }) => op === '&') }
}

// The commands as they are written, a function body where it is defined. Only the tests call it, to pin how a line is split.
export const commandsOf = (line: string): string[][] => readLine(line).tokens.flatMap(({ words }) => (words ? [words] : []))

// make, gradle and mvn name the work as targets or goals among options and variables, so they are not matched by the pattern above: the
// check is the program and the first of its test, build or check goal (`make -C build test`, `mvn clean verify`). A word that an option
// takes as its value (`-C build`, `-pl app`) is no goal. `make` and `gradle` with no goal at all build everything and count, `mvn` alone does not.
const MAKE_VALUES = ['-C', '-f', '-I', '-o', '-W', '--directory', '--file', '--makefile']
const GRADLE_VALUES = [
  '-p',
  '-b',
  '-c',
  '-I',
  '-g',
  '-x',
  '--project-dir',
  '--build-file',
  '--settings-file',
  '--init-script',
  '--gradle-user-home',
  '--exclude-task',
]
const MAVEN_VALUES = ['-f', '-pl', '-P', '-T', '-s', '-rf', '-gs', '-t', '-l', '-b']
const BUILD_GOALS = ['test', 'build', 'check']
const MAVEN_GOALS = ['test', 'package', 'verify']
const GOAL_PROGRAMS = new Map([
  ['make', { goals: BUILD_GOALS, values: MAKE_VALUES, bare: true }],
  ['gradle', { goals: BUILD_GOALS, values: GRADLE_VALUES, bare: true }],
  ['gradlew', { goals: BUILD_GOALS, values: GRADLE_VALUES, bare: true }],
  ['mvn', { goals: MAVEN_GOALS, values: MAVEN_VALUES, bare: false }],
  ['mvnw', { goals: MAVEN_GOALS, values: MAVEN_VALUES, bare: false }],
])
function goalCheck(program: string, args: string[]): string | null {
  const spec = GOAL_PROGRAMS.get(program)!
  const goals: string[] = []
  for (let i = 0; i < args.length; i++) {
    const word = args[i]!
    if (spec.values.includes(word)) i += 1
    else if (word === '-j' && /^\d+$/.test(args[i + 1] ?? '')) i += 1
    else if (!word.startsWith('-') && !isAssignment(word)) goals.push(word.toLowerCase())
  }
  // the name has to end there, as for the pattern above: `test:unit` is the goal `test`, `testing` is none
  for (const goal of goals) {
    const name = spec.goals.find(g => goal.startsWith(g) && !/[\w./-]/.test(goal[g.length] ?? ''))
    if (name !== undefined) return `${program} ${name}`
  }
  return goals.length === 0 && spec.bare ? program : null
}

// Options between a package manager and its subcommand (`npm --prefix app test`, `pnpm -r test`, `yarn workspace a test`, `cargo +nightly
// test`) are skipped, with the word an option takes as its value.
const FRONT_VALUES = new Map([
  ['npm', ['--prefix', '-C', '--workspace', '-w']],
  ['pnpm', ['--filter', '-F', '--dir', '-C']],
  ['yarn', ['--cwd']],
  ['bun', ['--cwd']],
  ['npx', ['-p', '--package']],
])
function withoutFrontOptions(program: string, args: string[]): string[] {
  if (program === 'cargo') return args[0]?.startsWith('+') ? args.slice(1) : args
  const values = FRONT_VALUES.get(program)
  if (!values) return args
  let i = program === 'yarn' && args[0] === 'workspace' ? 2 : 0
  while (i < args.length && args[i]!.startsWith('-')) i += values.includes(args[i]!) ? 2 : 1
  return args.slice(i)
}

const isTimeout = (word: string) => word === 'timeout' || word === 'gtimeout'
// The options of `timeout` that take the next word as their value.
const TIMEOUT_VALUES = ['-k', '-s', '--kill-after', '--signal']
// Where the command starts that `timeout`, at `at`, runs: after its options and the duration.
function afterTimeout(words: string[], at: number): number {
  let i = at + 1
  while (words[i]?.startsWith('-')) i += TIMEOUT_VALUES.includes(words[i]!) ? 2 : 1
  return i + 1
}

// A command without what comes before the program: `FOO=1 uv run pytest -x` is `pytest -x`.
function withoutPrefixes(words: string[]): string[] {
  let i = 0
  while (i < words.length) {
    const word = words[i]!
    const next = words[i + 1]
    if (isAssignment(word) || BEFORE.has(word)) i += 1
    else if (isTimeout(word)) i = afterTimeout(words, i)
    else if ((word === 'uv' || word === 'poetry' || word === 'pipenv') && next === 'run') i += 2
    else if ((word === 'bundle' || word === 'pnpm') && next === 'exec') i += 2
    else break
  }
  return words.slice(i)
}

// A path names the program by its last part: ./gradlew, node_modules/.bin/eslint
const programOf = (word: string) => word.slice(word.lastIndexOf('/') + 1).toLowerCase()

// The tool a package manager starts by its name, with its arguments, or null: `pnpm exec vitest run` starts `vitest run`.
function startedTool(program: string, args: string[]): string[] | null {
  if (!STARTERS.has(program)) return null
  let tool = START_WORDS.has(args[0] ?? '') ? args.slice(1) : args
  while (tool[0]?.startsWith('-')) tool = tool.slice(1)
  return STARTABLE.has(programOf(tool[0] ?? '')) ? tool : null
}

// The options of node that take the next word as their value, as far as they can stand before `--test`.
const NODE_VALUES = ['--import', '--require', '-r', '--loader', '--env-file', '--test-reporter', '--test-reporter-destination']
// `node --test` runs tests; after the name of a script the words belong to the script.
function isNodeTest(args: string[]): boolean {
  for (let i = 0; i < args.length && args[i]!.startsWith('-'); i++) {
    if (args[i] === '--test') return true
    if (NODE_VALUES.includes(args[i]!)) i++
  }
  return false
}

// The words of a program that the pattern of the checks can read: what stands between the program and its subcommand is taken out, and
// for a program whose check is an option (`node --test`, `prettier -c`) that option is put first.
function argumentsOf(program: string, args: string[]): string[] {
  if (program === 'node') return isNodeTest(args) ? ['--test'] : args
  if (program === 'prettier') return args.some(arg => arg === '--check' || arg === '-c') ? ['--check'] : []
  if (program === 'python' || program === 'python3') {
    const at = args.indexOf('-m')
    return at > 0 && args.slice(0, at).every(arg => arg.startsWith('-')) ? args.slice(at) : args
  }
  return args
}

// The check one command runs, in a form that matches the same check run again with other arguments, or null.
function checkOfWords(words: string[]): string | null {
  const [first, ...rest] = withoutPrefixes(words)
  if (first === undefined) return null
  const program = programOf(first)
  if (GOAL_PROGRAMS.has(program)) return goalCheck(program, rest)
  const args = withoutFrontOptions(program, rest)
  const tool = startedTool(program, args)
  // a tool has one name, whatever starts it: a failure of `npx vitest` is taken away by `vitest`
  if (tool) return checkOfWords(tool)
  const found = [program, ...argumentsOf(program, args)].join(' ').match(CHECK)
  return found ? found[0].toLowerCase().replace(/\s+/g, ' ') : null
}

// What a command line runs, with its functions at their calls.
function runLine(line: string) {
  const { tokens, isParallel } = readLine(line)
  return { ...runOf(tokens, checkOfWords), isParallel }
}

// Every check a command line runs, in order, each once: `npm run build && npm test` runs two.
export function checksOf(line: string): string[] {
  const checks: string[] = []
  for (const { check } of runLine(line).commands) {
    if (check !== null && !checks.includes(check)) checks.push(check)
  }
  return checks
}

// The first check of a command line, or null.
export const checkOf = (line: string): string | null => checksOf(line)[0] ?? null

// Commands that change files, so that the run after them is a run on something else.
const CHANGERS = new Set(['cp', 'mv', 'patch', 'python', 'python3', 'node', 'perl', 'ruby'])
const GIT_CHANGES = new Set(['checkout', 'restore', 'reset', 'stash', 'apply', 'revert', 'switch'])
function changesFiles(words: string[]): boolean {
  const [first = '', ...args] = withoutPrefixes(words)
  const program = programOf(first)
  if (program === 'sed') return args.some(arg => /^(?:-\w*i|--in-place)/.test(arg))
  if (program === 'git') return GIT_CHANGES.has(args[0] ?? '')
  return CHANGERS.has(program)
}

// How the results of a line with checks relate to each other and to its exit code.
export type Reading = {
  // The exit code answers for the check: it is the only one and the last command, and nothing runs beside it. `cd app && npm test` is
  // such a line, `npm test | tail`, `npm test; date` and `npm test || true` are not.
  isExitHonest: boolean
  // More than one command of the line is a check: a pass in the output then says nothing about the others.
  hasSeveralChecks: boolean
  // 'any': commands run side by side, their results come in no order. 'rerun': files changed and every check that ran before the
  // change ran again after it, so the last result replaces the ones before. 'last': the last result counts. 'unclear': there is a
  // single `&` in the line but no check in the background, and something was checked again after a change: a failure before a last
  // pass may be the one the change was made for.
  order: 'any' | 'rerun' | 'last' | 'unclear'
  // The words of each command that is a check, as written: a missing program among them means that the check did not run.
  checkCommands: string[][]
  // A check runs behind `timeout`, which can cut it off without a word.
  isTimed: boolean
}

// `python3 -m pytest` and `node --test` are checks, not scripts that change something.
const isChange = ({ words, check }: Command) => check === null && changesFiles(words)

// Whether every check that ran before the command at `change` runs again after it.
function allRunAfter(commands: Command[], change: number): boolean {
  const after = new Set(commands.slice(change + 1).map(({ check }) => check))
  return commands.slice(0, change).every(({ check }) => check === null || after.has(check))
}

// Whether files change after a check and every check that ran up to then runs again.
function isRunAgain(commands: Command[]): boolean {
  const first = commands.findIndex(({ check }) => check !== null)
  const change = commands.findIndex((command, i) => i > first && isChange(command))
  return first !== -1 && change !== -1 && allRunAfter(commands, change)
}

// Whether files change between two calls of one function and every check from before runs again. The function may be the test
// itself, with a program inside that is no known check.
function isCalledAgain(commands: Command[], calls: Call[]): boolean {
  const first = new Map<string, number>()
  // for the first call of each function, where its last one starts
  const reach = new Map<number, number>()
  for (const { name, command } of calls) {
    const start = first.get(name) ?? command
    first.set(name, start)
    reach.set(start, command)
  }
  let last = 0
  const change = commands.findIndex((command, i) => {
    last = Math.max(last, reach.get(i) ?? 0)
    return last > i && isChange(command)
  })
  return change !== -1 && allRunAfter(commands, change)
}

export function readingOf(line: string): Reading {
  const { commands, calls, isCheckInBackground, isParallel } = runLine(line)
  const checkCommands = commands.filter(({ check }) => check !== null).map(({ words }) => words)
  const count = checkCommands.length
  const isExitHonest = !isParallel && count === 1 && commands.at(-1)!.check !== null
  const hasSeveralChecks = count > 1
  const isAgain = isRunAgain(commands)
  let order: Reading['order'] = isAgain ? 'rerun' : 'last'
  if (isParallel) order = !isCheckInBackground && (isAgain || isCalledAgain(commands, calls)) ? 'unclear' : 'any'
  const isTimed = checkCommands.some(words => words.slice(0, words.length - withoutPrefixes(words).length).some(isTimeout))
  return { isExitHonest, hasSeveralChecks, order, checkCommands, isTimed }
}

// A line that ran several checks tells only that it failed, not which of them: the exit code and the host's mark are one for the whole
// line, and the names in the output are not read. The failure is kept as the checks joined, shown as the check when there is one, and
// as `check` when there are several.
const JOIN = ' + '
export const failureKey = (checks: string[]) => checks.join(JOIN)
export const failureLabel = (key: string) => (key.includes(JOIN) ? 'check' : key)
// A line whose run passed (see `verdictOf`) passed every check it ran, so it takes away a failure whose checks were all among them.
export const hasPassed = (key: string, passed: string[]) => key.split(JOIN).every(check => passed.includes(check))

// What the tool answers for a command that ran and exited with a code other than 0 (measured: `Exit code 254`, then the output).
// A command the person interrupted or that ran into its timeout is answered the same way, with the code of the signal that ended it and
// one more line (measured: `Exit code 137` and `[Request interrupted by user for tool use]`, `Exit code 143` and `Command timed out
// after 1s`). That is no result of the check, so it counts as no failure.
const RAN_AND_FAILED = /^Exit code [1-9]\d*/
const CUT_OFF = /^Exit code \d+\n(?:\[Request interrupted|Command timed out)/
export const ranAndFailed = (text: unknown) => typeof text === 'string' && RAN_AND_FAILED.test(text) && !CUT_OFF.test(text)
// The codes with which `timeout` ends a command it cut off: 124, and 137 where it had to kill it.
const TIMED_OUT = /^Exit code (?:124|137)\b/
export const isTimeoutCode = (text: unknown) => typeof text === 'string' && TIMED_OUT.test(text)
