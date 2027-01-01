// The verdict on a finished run of a check: did it fail or pass, or does it not tell. The exit code answers only where the check is
// the only check of the line and also its last command, and nothing runs beside it; the host's report of a failure counts there too.
// Elsewhere, as behind a pipe, the code is another command's, and what the host and the output say counts.

import { isTimeoutCode, readingOf } from './shell'

// What the host puts into `hiddenRunFailure` when the output tells of a failure that the exit code of 0 hides, as behind a pipe
// (seen from Claude Code 2.1.334 on, marked as internal in its types). Another value is not understood and counts as none.
const HIDDEN_FAILURES = new Set<unknown>(['tests', 'other'])

export type Verdict = 'failed' | 'passed'
export type Run = { command: string; isError: boolean; hidden: unknown; text: unknown }

const COLORS = /\u001b\[[0-9;]*m/g

// A line in which a tool says that its run failed. Only forms seen in the output of the tools themselves: `Error:` or `failed`
// anywhere would also hit printed source and logs.
const FAILED = [
  /(?<![\w=.])[1-9]\d* failed(?=$|\s*[|(;]|, \d| in \d)/, // pytest, vitest, jest, deno
  /^[1-9]\d* (?:failing|fail)\b/, // mocha, bun
  /(?<![\w=.])[1-9]\d* errors? in \d/, // pytest (a file that did not load), mypy
  /^(?:--- )?FAIL(?:$|[\s:])/, // go, vitest
  /^FAILED (?:\S+::|\()/, // pytest, unittest
  /^\(fail\) /, // bun
  /^(?:# |ℹ )fail [1-9]/, // node
  /^test result: FAILED/, // cargo
  /^error(?:\[E\d+\]: |: (?:could not compile|\d+ targets? failed|[Tt]est failed|Type checking failed))/, // cargo, deno
  /\berror TS\d+: /, // tsc
  /^(?:\S+\.go:\d+:\d+|vet): /, // go build, go vet
  /^(?:✘ )?Found [1-9]\d* (?:errors?|problems?)\b(?!.*\b0 remaining)/, // ruff, deno lint, claude plugin validate
  /^✘ Validation failed/, // claude plugin validate
  /^✖ \d+ problems? \([1-9]\d* error/, // eslint
  /^[1-9]\d* errors?, \d+ warnings?/, // pyright
  /^make(?:\[\d+\])?: \*\*\* /,
  /^npm (?:error|ERR!) /,
  /\bELIFECYCLE\b/, // pnpm
  /^claude plugin test: .*: no hooks module/,
  /^\[warn\] Code style issues /, // prettier
  /^Error occurred when checking code style/, // prettier
  /^✖ failing tests:/, // node
  /^error: script "[^"]*" exited with code/, // bun run
  /^error Command failed with exit code/, // yarn
  /^× Some errors were emitted while running checks/, // biome
  /^Error: No tests found$/, // playwright
  /^error: Could not resolve: /, // bun build
  /^NO TESTS RAN$/, // unittest
  /^Executed \d+ tests?, with [1-9]\d* failure/, // swift, XCTest
  /^✘ Test run with /, // swift, Swift Testing
  /\.swift:\d+:\d+: error: /, // swift
  /^error: fatalError/, // swift
  /^\d+ examples?, [1-9]\d* failure/, // rspec
  /^\d+ examples?, .*\b[1-9]\d* errors? occurred outside/, // rspec
  /^Failed examples:/, // rspec
  /^ERROR: Coverage for .* does not meet /, // vitest
  /^Errors\s+[1-9]\d* errors?$/, // vitest, an error outside any test
  /^Jest: Coverage for .* does not meet /, // jest
  /^ℹ Error: [\d.]+% \w+ coverage does not meet threshold/, // node
]
// A line in which a tool says that its run passed.
const PASSED = [
  /(?<![\w=.])[1-9]\d* passed\b/, // pytest, vitest, jest, deno
  /^[1-9]\d* passing\b/, // mocha
  /^ok\s/, // go
  /^OK(?:$| \()/, // unittest
  /^0 fail$/, // bun
  /^(?:# |ℹ )fail 0$/, // node
  /^test result: ok/, // cargo
  /^Finished `/, // cargo
  /^All checks passed/, // ruff
  /^Found \d+ errors? \(.*\b0 remaining/, // ruff --fix
  /^Success: no issues found/, // mypy
  /^0 errors, \d+ warnings?/, // pyright
  /^✔ Validation passed/, // claude plugin validate
  /^All matched files use Prettier/,
  /^Checked \d+ files? in .*No fixes applied/, // biome
  /^Executed \d+ tests?, with 0 failures/, // swift, XCTest
  /^✔ Test run with [1-9]/, // swift, Swift Testing; a run of 0 tests follows every XCTest run
  /^Build complete!/, // swift
  /^\d+ examples?, 0 failures$/, // rspec
  /^Done in \d[\d.]*s\.$/, // yarn
]
// A failure that a pass printed after it does not take back. `failed` is the line of the failure, `pass` the pass it outweighs (without
// one, any pass), and `isOver` tells the line after which it outweighs nothing more.
type Outweigh = { failed: RegExp; pass?: RegExp; isOver: (line: string, isPass: boolean) => boolean }
const OUTWEIGHS: Outweigh[] = [
  // vitest, jest, pytest-cov: a test file that did not load or a missed coverage, right above the line with the passed tests
  { failed: /^(?:Test (?:Files|Suites):?\s+[1-9]\d* failed|FAIL Required test coverage)/, isOver: () => true },
  // playwright: the failed tests first and the passed ones last (`1 failed`, their names, `1 passed (520ms)`); a new run starts with `Running`
  { failed: /^[1-9]\d* failed$/, pass: / passed \([\d.]+m?s\)$/, isOver: (line, isPass) => isPass || /^Running \d+ tests? using /.test(line) },
  // jest: a missed coverage above the lines with its tests, the last of which is `Tests:`
  { failed: /^Jest: Coverage for .* does not meet /, isOver: line => /^Tests:\s/.test(line) },
]

// How a shell, or Python for a module, says that a program is not there. The name is one word: `command not found: a -s=b` names a
// command that no check of the line has.
const NO_PROGRAM = [
  /^(?:\(eval\)|zsh):(?:\d+:)? command not found: (\S+)$/, // zsh
  /^(?:\/(?:usr\/)?bin\/)?(?:ba|da)?sh: (?:(?:line )?\d+: )?([^\s:]+): (?:command )?not found$/, // bash, sh, dash
]
const NO_MODULE = /^(?:\S*\/)?[Pp]ython[\d.]*: No module named (\S+)$/

// Whether the line says that a program of a check is missing: the check itself or what starts it, such as `timeout`. Behind a pipe
// that is all a run prints that never started. `commands` are the words of the commands of the line that are checks.
function isMissing(line: string, commands: string[][]): boolean {
  const program = NO_PROGRAM.map(form => line.match(form)?.[1]).find(name => name !== undefined)
  if (program !== undefined) return commands.some(words => words.includes(program))
  const module = line.match(NO_MODULE)?.[1]
  return module !== undefined && commands.some(words => words.some((word, i) => word === '-m' && words[i + 1] === module))
}

const isAny = (forms: RegExp[], line: string) => forms.some(form => form.test(line))

// What the output of a run says, or null when no line of it is a result. The last result counts: a line that fails first and then
// passes ended well. With `isAnyOrder` the results come in no order, and one failure is enough. A missing program of one of the
// `checks` is a failure too.
export function resultOf(text: unknown, isAnyOrder = false, checks: string[][] = []): Verdict | null {
  // Of a very long output the hook gets only the first 2 KB (measured, Claude Code 2.1.358): its last line is no end.
  if (typeof text !== 'string' || text.startsWith('<persisted-output>')) return null
  const lines = text
    .replace(COLORS, '')
    .split('\n')
    .map(line => line.trim())
    .filter(line => line !== '')
  let result: Verdict | null = null
  // the failures that still outweigh a pass
  const open = new Set<Outweigh>()
  for (const line of lines) {
    const isFail = isAny(FAILED, line) || isMissing(line, checks)
    const isPass = !isFail && isAny(PASSED, line)
    if (isFail) result = 'failed'
    else if (isPass) result = [...open].some(({ pass }) => pass?.test(line) ?? true) ? 'failed' : 'passed'
    for (const outweigh of OUTWEIGHS) {
      if (outweigh.isOver(line, isPass)) open.delete(outweigh)
      if (outweigh.failed.test(line)) open.add(outweigh)
    }
    if (isAnyOrder && result === 'failed') break
  }
  return result
}

// Null when the run says nothing about its checks: the line ends in an error while the output says that the only check passed, so
// something else failed, or the check in a way its output does not tell. Null too when `timeout` may have cut the check off, which
// counts like the time limit of the tool: by its exit code, or behind a pipe, where then nothing tells how the run ended.
export function verdictOf({ command, isError, hidden, text }: Run): Verdict | null {
  const hostFailed = HIDDEN_FAILURES.has(hidden)
  const { isExitHonest, hasSeveralChecks, order, checkCommands, isTimed } = readingOf(command)
  // An honest exit code needs no look at the output.
  const isCutOff = isTimed && isError && isTimeoutCode(text)
  if (isExitHonest) {
    if (hostFailed) return 'failed'
    if (isCutOff) return null
    return isError ? 'failed' : 'passed'
  }
  const printed = resultOf(text, order === 'any', checkCommands)
  // Where the order is unclear, a failure before a last pass decides nothing, whatever the host says.
  if (order === 'unclear' && printed === 'passed' && resultOf(text, true, checkCommands) === 'failed') return null
  const isUntold = isError && printed === 'passed'
  // After a change to the files the host's mark may stand for a run that is outdated: the last result counts against it.
  if (order === 'rerun' && printed !== null) return isUntold ? null : printed
  if (hostFailed) return 'failed'
  // With several checks the exit error may come from one of them.
  if (isUntold) return hasSeveralChecks ? 'failed' : null
  if (printed !== null) return printed
  if (isError) return isCutOff ? null : 'failed'
  return isTimed ? null : 'passed'
}
