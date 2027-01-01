// The verdict on a finished run of a check: did it fail or pass. The exit code answers where the check is the last command of the
// line. Elsewhere, as behind a pipe, it is the code of another command, and what the host and the output say counts.

import { readingOf } from './shell'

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
// A failure that a tool prints right above the line with the tests that passed: a test file that did not load (vitest, jest), a
// coverage below its limit (pytest-cov).
const FAILED_ABOVE = [/^Test (?:Files|Suites):?\s+[1-9]\d* failed/, /^FAIL Required test coverage/]
// Playwright prints the failed tests first and the passed ones last: `1 failed`, their names, `1 passed (520ms)`. A new run starts with
// `Running`.
const FAILED_FIRST = /^[1-9]\d* failed$/
const PASSED_LAST = / passed \([\d.]+m?s\)$/
const NEW_RUN = /^Running \d+ tests? using /

const isAny = (forms: RegExp[], line: string) => forms.some(form => form.test(line))

// What the output of a run says, or null when no line of it is a result. The last result counts: a line that fails first and then
// passes ended well. With `isAnyOrder` the results come in no order, and one failure is enough.
export function resultOf(text: unknown, isAnyOrder = false): Verdict | null {
  // Of a very long output the hook gets only the first 2 KB (measured, Claude Code 2.1.358): its last line is no end.
  if (typeof text !== 'string' || text.startsWith('<persisted-output>')) return null
  const lines = text
    .replace(COLORS, '')
    .split('\n')
    .map(line => line.trim())
    .filter(line => line !== '')
  let result: Verdict | null = null
  let hasFailedFirst = false
  for (const [i, line] of lines.entries()) {
    if (NEW_RUN.test(line)) hasFailedFirst = false
    if (isAny(FAILED, line)) {
      result = 'failed'
      hasFailedFirst ||= FAILED_FIRST.test(line)
    } else if (isAny(PASSED, line)) {
      const isFailed = isAny(FAILED_ABOVE, lines[i - 1] ?? '') || (hasFailedFirst && PASSED_LAST.test(line))
      result = isFailed ? 'failed' : 'passed'
      hasFailedFirst = false
    }
    if (isAnyOrder && result === 'failed') break
  }
  return result
}

export function verdictOf({ command, isError, hidden, text }: Run): Verdict {
  const hostFailed = HIDDEN_FAILURES.has(hidden)
  const { isExitHonest, hasSeveralChecks, order } = readingOf(command)
  // An honest exit code needs no look at the output.
  if (isExitHonest) return isError || hostFailed ? 'failed' : 'passed'
  const printed = resultOf(text, order === 'any')
  // After a change to the files the host's mark may stand for a run that is outdated: the last result counts against it.
  if (order === 'rerun' && printed !== null) return printed
  if (hostFailed) return 'failed'
  // The line ends in an error while the output says passed: with one check something else failed, with more it may be one of them.
  if (isError && hasSeveralChecks) return 'failed'
  return printed ?? (isError ? 'failed' : 'passed')
}
