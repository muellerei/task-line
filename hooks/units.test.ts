import { test, expect } from 'claude-code/testing'

import type { Task, TaskList } from '../types'
import { LABEL_MIN, endOf, itemsOf, labelIn, rowShapeOf, withoutTask } from './background'
import { TYPE_MAX, cellsOf, fit, plain, width } from './cells'
import { settingToMs, timingOf } from './config'
import { layout, progressOf } from './layout'
import { issue, put } from './lists'
import type { Timing } from './lists'
import { resultOf, verdictOf } from './output'
import { register } from './register'
import { endText, notifications } from './test-support'
import { checkOf, checksOf, commandsOf, failureKey, failureLabel, hasPassed, ranAndFailed, readingOf } from './shell'

const cp = (code: number) => String.fromCodePoint(code)

test('cellsOf: the first and the last code point on each side of every wide range', async () => {
  // [code point, cells]
  const table: [number, number][] = [
    [0x41, 1],
    [0x7e, 1],
    // emoji below the wide blocks: two cells inside a range, one cell on each side of it
    [0x2319, 1],
    [0x231a, 2],
    [0x231b, 2],
    [0x231c, 1],
    [0x2704, 1],
    [0x2705, 2],
    [0x2706, 1],
    [0x2b4f, 1],
    [0x2b50, 2],
    [0x2b51, 1],
    [0x1f004, 2],
    [0x1f005, 1],
    [0xe4, 1],
    [0x20ac, 1],
    [0x2ff, 1],
    [0x300, 0],
    [0x36f, 0],
    [0x370, 1],
    [0x200c, 1],
    [0x200d, 0],
    [0x200e, 1],
    [0xfdff, 1],
    [0xfe00, 0],
    [0xfe0f, 0],
    [0xfe10, 1],
    [0x10ff, 1],
    [0x1100, 2],
    [0x115f, 2],
    [0x1160, 1],
    [0x2e7f, 1],
    [0x2e80, 2],
    [0xa4cf, 2],
    [0xa4d0, 1],
    [0xabff, 1],
    [0xac00, 2],
    [0xd7a3, 2],
    [0xd7a4, 1],
    [0xf8ff, 1],
    [0xf900, 2],
    [0xfaff, 2],
    [0xfb00, 1],
    [0xfe2f, 1],
    [0xfe30, 2],
    [0xfe6f, 2],
    [0xfe70, 1],
    [0xfeff, 1],
    [0xff00, 2],
    [0xff60, 2],
    [0xff61, 1],
    [0xffdf, 1],
    [0xffe0, 2],
    [0xffe6, 2],
    [0xffe7, 1],
    // the wide enclosed ideographs and squares between the emoji blocks (East Asian Width W), one cell on each side
    [0x1f1ff, 1],
    [0x1f200, 2],
    [0x1f202, 2],
    [0x1f203, 1],
    [0x1f20f, 1],
    [0x1f210, 2],
    [0x1f23b, 2],
    [0x1f23c, 1],
    [0x1f23f, 1],
    [0x1f240, 2],
    [0x1f248, 2],
    [0x1f249, 1],
    [0x1f24f, 1],
    [0x1f250, 2],
    [0x1f251, 2],
    [0x1f252, 1],
    [0x1f25f, 1],
    [0x1f260, 2],
    [0x1f265, 2],
    [0x1f266, 1],
    [0x1f2ff, 1],
    [0x1f300, 2],
    [0x1f600, 2],
    [0x1faff, 2],
    [0x1fb00, 1],
    [0x1ffff, 1],
    [0x20000, 2],
    [0x3fffd, 2],
    [0x3fffe, 1],
  ]
  for (const [code, cells] of table) expect(cellsOf(cp(code)), `U+${code.toString(16)}`).toBe(cells)
})

test('width: empty text, plain text, wide text, combining marks and mixes', async () => {
  expect(width('')).toBe(0)
  expect(width('abc')).toBe(3)
  expect(width('日本')).toBe(4)
  expect(width('a日')).toBe(3)
  expect(width('é')).toBe(1)
  expect(width('👍🏽')).toBe(4)
  expect(width('Ünïcödé')).toBe(7)
  expect(width(' ')).toBe(1)
})

test('fit: always exactly the asked cells, cut with an ellipsis, never splitting a wide character', async () => {
  expect(fit('abc', 0)).toBe('')
  expect(fit('abc', -3)).toBe('')
  expect(fit('', 0)).toBe('')
  expect(fit('', 3)).toBe('   ')
  expect(fit('abc', 3)).toBe('abc')
  expect(fit('abc', 5)).toBe('abc  ')
  expect(fit('abcd', 3)).toBe('ab…')
  expect(fit('abcdef', 1)).toBe('…')
  expect(fit('abcdef', 2)).toBe('a…')
  // The ellipsis takes a cell: a text one cell too long is cut, one that fits is not.
  expect(fit('abcd', 4)).toBe('abcd')
  expect(fit('abcde', 4)).toBe('abc…')
  // A wide character that would cross the border is left out and its cell padded.
  expect(fit('日本語', 4)).toBe('日… ')
  expect(fit('日本語', 5)).toBe('日本…')
  expect(fit('日本語', 6)).toBe('日本語')
  expect(fit('日本語', 7)).toBe('日本語 ')
  expect(fit('日本語', 1)).toBe('…')
  expect(fit('日本語', 2)).toBe('… ')
  for (const text of ['', 'a', 'abc', '日本語', 'a日b本c', '👍🏽 ok', 'ééé'])
    for (let cells = 0; cells <= 12; cells++) expect(width(fit(text, cells)), `${JSON.stringify(text)} in ${cells}`).toBe(cells)
})

test('progressOf: neither the bar nor the percent reaches the end early or stays empty once a task is done', async () => {
  // [done, total, bar, filled, percent]
  const table: [number, number, number, number, number][] = [
    [0, 5, 20, 0, 0],
    [1, 5, 20, 4, 20],
    [1, 2, 10, 5, 50],
    [1, 3, 10, 3, 33],
    [2, 3, 10, 7, 67],
    [5, 5, 20, 20, 100],
    [1, 1, 10, 10, 100],
    // one done in many: rounding would say 0, the bar shows one cell and the percent one
    [1, 200, 60, 1, 1],
    [1, 100, 10, 1, 1],
    // all but one done in many: rounding would say 100, the bar stops one cell short and the percent at 99
    [199, 200, 60, 59, 99],
    [99, 100, 10, 9, 99],
    [995, 1000, 60, 59, 99],
    // lists that make no sense are empty and never throw
    [0, 0, 20, 0, 0],
    [3, 0, 20, 0, 0],
    [-1, 5, 20, 0, 0],
    // more done than there are tasks is finished
    [6, 5, 20, 20, 100],
  ]
  for (const [done, total, bar, filled, percent] of table) expect(progressOf(done, total, bar), `${done}/${total} in ${bar}`).toEqual({ filled, percent })
})

const row = (label: string, done = 0, total = 2, note: string | null = null) => ({ name: label, glyph: '●', color: 'claude', label, done, total, note })

test('layout: the bar takes its share of the width within its limits, the label slot fits the longest label', async () => {
  const one = [row('Write tests')]
  // columns -> bar. Fixed part: margin 2 + glyph 1 + count 3 + percent 4 + gaps 4 = 14; label 11.
  const bars: [number, number][] = [
    [1000, 60],
    [200, 60],
    [150, 60],
    // the share (40%) reaches the maximum at 150 columns
    [149, 59],
    [148, 59],
    [100, 40],
    [80, 32],
    [60, 24],
    [50, 20],
    // the room left (columns - 14 - 11) becomes the limit below 42 columns
    [43, 17],
    [42, 16],
    [41, 16],
    [40, 15],
    [36, 11],
    [35, 10],
    // below that the minimum bar stays
    [34, 10],
    [30, 10],
    [10, 10],
    [1, 10],
    [0, 10],
    [-5, 10],
  ]
  for (const [columns, bar] of bars) expect(layout(one, columns).bar, `${columns} columns`).toBe(bar)
  // a width that is no number counts as the default of 100
  expect(layout(one, NaN).bar).toBe(40)
  expect(layout(one, Infinity).bar).toBe(40)
  expect(layout(one, -Infinity).bar).toBe(40)

  // the label slot: as long as the longest label, at least 8 cells, at most 35% of the width (but never below 8)
  expect(layout([row('Done')], 100).label).toBe(8)
  expect(layout([row('12345678')], 100).label).toBe(8)
  expect(layout([row('123456789')], 100).label).toBe(9)
  expect(layout([row('x'.repeat(35))], 100).label).toBe(35)
  expect(layout([row('x'.repeat(36))], 100).label).toBe(35)
  expect(layout([row('x'.repeat(500))], 100).label).toBe(35)
  // the label gives way to the floor of 4 cells when the row would not fit
  expect(layout([row('x'.repeat(500))], 20).label).toBe(4)
  expect(layout([row('x'.repeat(500))], 0).label).toBe(4)
  expect(layout([row('日本語のタスク')], 100).label).toBe(14)
  // the longest of several labels decides
  expect(layout([row('ab'), row('abcdefghijkl'), row('abc')], 100).label).toBe(12)
})

test('layout: a note and a longer count make room, so the bar gives way', async () => {
  const waiting = [row('Write tests', 0, 2, 'needs you')]
  // fixed 14 + note 9 + 1 = 24; label 11
  expect(layout(waiting, 100).bar).toBe(40)
  expect(layout(waiting, 60).bar).toBe(24)
  expect(layout(waiting, 46).bar).toBe(11)
  expect(layout(waiting, 45).bar).toBe(10)
  // the widest count of all rows counts: 10/12 has five cells where 1/2 has three
  const counts = [row('Write tests', 1, 2), row('Write tests', 10, 12)]
  expect(layout(counts, 40).bar).toBe(13)
  expect(layout([row('Write tests', 1, 2)], 40).bar).toBe(15)
  // the note of any row counts
  expect(layout([row('Write tests'), row('Write tests', 0, 2, 'npm test failed')], 100).bar).toBe(40)
  // fixed 14 + note 15 + 1 = 30; label 11; the room left is columns - 41
  const failed = [row('Write tests'), row('Write tests', 0, 2, 'npm test failed')]
  expect(layout(failed, 56).bar).toBe(15)
  expect(layout(failed, 57).bar).toBe(16)
  expect(layout(failed, 58).bar).toBe(17)
})

const list = (name: string, tasks: number, extra: Partial<TaskList> = {}): TaskList => ({
  name,
  tasks: Array.from({ length: tasks }, (_, i): Task => ({ id: `${name}${i}`, subject: `Task ${i}`, status: 'pending' })),
  doneAt: null,
  isHidden: false,
  ...extra,
})

// 20 seconds for both times: the edges of the tests below (19_999 and 20_000 ms) hang on this number.
const TWENTY_SECONDS: Timing = { lingerMs: 20_000, joinMs: 20_000 }

test('put: the touched list moves to the end, an empty result drops it, faded finished lists are forgotten', async () => {
  const keep = (tasks: Task[]) => tasks
  // a new list is appended
  expect(put([], 'a', () => list('a', 1).tasks, TWENTY_SECONDS).map(l => l.name)).toEqual(['a'])
  expect(put([list('a', 1)], 'b', () => list('b', 1).tasks, TWENTY_SECONDS).map(l => l.name)).toEqual(['a', 'b'])
  // the touched list moves to the end, and starts visible and unfinished
  const moved = put([list('a', 1, { doneAt: 5 }), list('b', 1)], 'a', keep, TWENTY_SECONDS)
  expect(moved.map(l => l.name)).toEqual(['b', 'a'])
  expect(moved[1]).toMatchObject({ doneAt: null, isHidden: false })
  // the change sees the tasks held, none for a list that is not there
  let seen: unknown = 'unset'
  put(
    [],
    'a',
    tasks => {
      seen = tasks
      return []
    },
    TWENTY_SECONDS,
  )
  expect(seen).toEqual([])
  put(
    [list('a', 2)],
    'a',
    tasks => {
      seen = tasks.length
      return tasks
    },
    TWENTY_SECONDS,
  )
  expect(seen).toBe(2)
  // no tasks left: the list is gone, the others stay
  expect(put([list('a', 1), list('b', 1)], 'a', () => [], TWENTY_SECONDS).map(l => l.name)).toEqual(['b'])
  expect(put([], 'a', () => [], TWENTY_SECONDS)).toEqual([])
  // another list that is hidden and finished is dropped; hidden but unfinished (dismissed), or finished but not yet hidden, stay
  const dropped = put(
    [list('done', 1, { isHidden: true, doneAt: 1 }), list('dismissed', 1, { isHidden: true }), list('fresh', 1, { doneAt: 1 })],
    'x',
    () => list('x', 1).tasks,
    TWENTY_SECONDS,
  )
  expect(dropped.map(l => l.name)).toEqual(['dismissed', 'fresh', 'x'])
  // the touched list itself, hidden and finished, is over: a task that comes to its name starts a new list
  const back = put([list('a', 3, { isHidden: true, doneAt: 1 })], 'a', tasks => [...tasks, ...list('b', 1).tasks], TWENTY_SECONDS)
  expect(back).toHaveLength(1)
  expect(back[0]?.tasks).toHaveLength(1)
  expect(back[0]).toMatchObject({ isHidden: false, doneAt: null })
  // hidden but not finished (dismissed with the button) carries on
  expect(put([list('a', 3, { isHidden: true })], 'a', tasks => [...tasks, ...list('b', 1).tasks], TWENTY_SECONDS)[0]?.tasks).toHaveLength(4)
  // faded by age: finished 20000 ms before now and more are over, 19999 is still shown, no time known is not faded
  const finished = (doneAt: number | null) => [list('a', 3, { doneAt })]
  const grown = (all: TaskList[], now?: number) => put(all, 'a', tasks => [...tasks, ...list('b', 1).tasks], TWENTY_SECONDS, now)[0]?.tasks.length
  expect(grown(finished(1000), 20_999)).toBe(4)
  expect(grown(finished(1000), 21_000)).toBe(1)
  expect(grown(finished(1000), 21_001)).toBe(1)
  expect(grown(finished(1000))).toBe(4)
  expect(grown(finished(1000), Number.NaN)).toBe(4)
  expect(grown(finished(null), 1e12)).toBe(4)
  expect(grown(finished(0), 20_000)).toBe(1)
  // the same holds for the lists beside it
  expect(put([list('x', 1, { doneAt: 1000 }), list('y', 1, { doneAt: 1000 })], 'z', () => list('z', 1).tasks, TWENTY_SECONDS, 21_000).map(l => l.name)).toEqual(
    ['z'],
  )
  expect(put([list('x', 1, { doneAt: 1000 }), list('y', 1, { doneAt: 1000 })], 'z', () => list('z', 1).tasks, TWENTY_SECONDS, 20_999).map(l => l.name)).toEqual(
    ['x', 'y', 'z'],
  )
  // the list given is left as it was
  const before = [list('a', 1), list('b', 1)]
  const snapshot = JSON.stringify(before)
  put(before, 'a', () => [], TWENTY_SECONDS)
  expect(JSON.stringify(before)).toBe(snapshot)
})

test('put: a new task joins a finished list that is shown and not older than the join time, and never one that is not shown', async () => {
  const grown = (timing: Timing, now: number) =>
    put([list('a', 3, { doneAt: 1000 })], 'a', tasks => [...tasks, ...list('b', 1).tasks], timing, now)[0]?.tasks.length
  // shown for 100 s, joins for 20 s: the join time ends first
  const long: Timing = { lingerMs: 100_000, joinMs: 20_000 }
  expect(grown(long, 20_999)).toBe(4)
  expect(grown(long, 21_000)).toBe(1)
  // shown for 5 s, joins for 20 s: no timer has hidden the list (as after a reload), but it is not shown any more, so nothing joins it
  const short: Timing = { lingerMs: 5_000, joinMs: 20_000 }
  expect(grown(short, 5_999)).toBe(4)
  expect(grown(short, 6_000)).toBe(1)
  // a join time of 0: nothing joins
  expect(grown({ lingerMs: 20_000, joinMs: 0 }, 1000)).toBe(1)
  // the lists beside it stay as long as they are shown, not as long as a task joins
  const beside = (now: number) => put([list('x', 1, { doneAt: 1000 })], 'z', () => list('z', 1).tasks, long, now).map(l => l.name)
  expect(beside(100_999)).toEqual(['x', 'z'])
  expect(beside(101_000)).toEqual(['z'])
})

test('settingToMs: a number is set to 0 up to 120 seconds, anything else is the fallback, never a 0 or a 1 by accident', async () => {
  const table: [unknown, number][] = [
    [15, 15_000],
    [5, 5_000],
    [2.5, 2_500],
    [0.0004, 0],
    [0.0006, 1],
    [0, 0],
    [-1, 0],
    [120, 120_000],
    [121, 120_000],
    // not a number, or not one a time can be: the fallback, 15 seconds
    [Number.NaN, 15_000],
    [undefined, 15_000],
    ['abc', 15_000],
    // what `Number(...)` would turn into 0, 1 or 5
    ['', 15_000],
    [null, 15_000],
    [false, 15_000],
    [[], 15_000],
    [true, 15_000],
    ['5', 15_000],
    [[5], 15_000],
    [{}, 15_000],
    [Number.POSITIVE_INFINITY, 15_000],
    [Number.NEGATIVE_INFINITY, 15_000],
  ]
  for (const [raw, ms] of table) expect([raw, settingToMs(raw)]).toEqual([raw, ms])
  expect(timingOf({ lingerSeconds: 5, joinSeconds: 10 })).toEqual({ lingerMs: 5_000, joinMs: 10_000 })
})

test('checkOf: names the check, in lower case and with single spaces, and finds nothing in look-alikes', async () => {
  const found: [string, string][] = [
    ['npm test', 'npm test'],
    ['NPM TEST', 'npm test'],
    ['npm   test', 'npm test'],
    ['npm\ttest', 'npm test'],
    ['npm run test', 'npm run test'],
    ['npm run  build', 'npm run build'],
    ['cd app && npm test -- --watch=false', 'npm test'],
    ['npm test && npm run build', 'npm test'],
    ['  pytest', 'pytest'],
    ['pytest;', 'pytest'],
    ['(pytest)', 'pytest'],
    ['"pytest"', 'pytest'],
    ['make', 'make'],
    ['make test', 'make test'],
    ['make -j4 test', 'make test'],
    ['make -j4', 'make'],
    ['make clean test', 'make test'],
    ['./gradlew clean build', 'gradlew build'],
    ['./gradlew', 'gradlew'],
    ['make -j 4', 'make'],
    ['make test:unit', 'make test'],
    ['mvn test:unit', 'mvn test'],
    ['make -C src', 'make'],
    ['make -f Makefile', 'make'],
    ['make CC=gcc', 'make'],
    ['make -C build test', 'make test'],
    ['make -j 4 test', 'make test'],
    ['gradle -p app test', 'gradle test'],
    ['mvn clean verify', 'mvn verify'],
    ['mvn -q test', 'mvn test'],
    ['mvn -pl app test', 'mvn test'],
    ['./mvnw test', 'mvnw test'],
    ['npm --prefix app test', 'npm test'],
    ['pnpm -r test', 'pnpm test'],
    ['pnpm --filter x build', 'pnpm build'],
    ['yarn workspace a test', 'yarn test'],
    ['cargo +nightly test', 'cargo test'],
    ['./gradlew test', 'gradlew test'],
    ['gradle check', 'gradle check'],
    ['CLAUDE PLUGIN TEST .', 'claude plugin test'],
    ['npm run test:unit', 'npm run test'],
    ['node_modules/.bin/tsc', 'tsc'],
    ['./node_modules/.bin/eslint src', 'eslint'],
    ['vendor/bin/phpunit', 'phpunit'],
  ]
  for (const [command, check] of found) expect(checkOf(command), command).toBe(check)
  const none = [
    '',
    ' ',
    'ls',
    'npm',
    'npm install',
    'npm testing',
    'npm tests',
    'npm run tester',
    'echo pytesting',
    'mypytest',
    'unittest',
    'pytests',
    'tsconfig.json',
    'tscheck',
    'cat tsc.log',
    'makefile',
    'cmake',
    'remake',
    'go tests',
    'go run main.go',
    'goto test',
    'taskset -c 0 ls',
    'tasks test',
    'task list',
    'just dance',
    'justtest',
    'cat pytest.ini',
    'cat jest.config.js',
    'ls tsc/',
    'rm -rf pytest_cache/',
    'make-dist',
    'make deploy',
    'make install',
    'make -C build install',
    'mvn',
    'mvn -v',
    'make testing',
    'mvn -f test clean',
    'make -C test install',
    'make CC=gcc install',
    'gradle -p test bootRun',
    'npm --prefix test install',
    'pnpm --filter build add x',
    'mvn -pl test clean',
    './gradlew bootRun',
    'gradle clean',
    'cat tsc.log',
    'git commit -m test',
    'cargo run',
    'cargo tests',
    'dotnet run',
    'mvn clean',
    'deno run x.ts',
    'python3 -m http.server',
  ]
  for (const command of none) expect(checkOf(command), `"${command}"`).toBeNull()
})

test('layout: with a dismiss button the row is two cells wider, and what is drawn stays inside the width', async () => {
  const note = (text: string | null) => [row('Write tests'), row('Write tests', 0, 2, text)]
  // the button and the gap before it take 2 more cells: the note is shown from 46 columns instead of 44
  expect(layout(note('npm test failed'), 46, true).showNote).toBe(true)
  expect(layout(note('npm test failed'), 45, true).showNote).toBe(false)
  expect(layout(note('npm test failed'), 44).showNote).toBe(true)
  // seen on a screen of about 58 columns: label 18 and bar 10 drew 60 cells
  const wide = [row('Probe9: Wait for sleep'), row('Probe10: bidi esrever test', 2, 3, 'npm test failed')]
  const l = layout(wide, 58, true)
  expect(l.showNote).toBe(true)

  // the cells that are drawn: margin 2, glyph 1, label, bar, count, percent 4, the note and the button 1, one gap between every two
  const drawn = (rows: ReturnType<typeof row>[], columns: number, button: boolean) => {
    const out = layout(rows, columns, button)
    const count = Math.max(...rows.map(r => width(`${r.done}/${r.total}`)))
    const notes = out.showNote ? Math.max(0, ...rows.map(r => (r.note ? width(r.note) : 0))) : 0
    const parts = [1, out.label, out.bar, count, 4, ...(notes > 0 ? [notes] : []), ...(button ? [1] : [])]
    return 2 + parts.reduce((a, b) => a + b, 0) + parts.length - 1
  }
  expect(drawn(wide, 58, true)).toBeLessThanOrEqual(58)
  const sets = [note(null), note('npm test failed'), note('needs you'), wide]
  for (const rows of sets) {
    for (const button of [true, false]) {
      // from the width where label floor 4 and bar 10 fit, the drawn row stays inside the width
      for (let columns = 36; columns <= 300; columns++)
        expect(drawn(rows, columns, button), `${columns} columns, button ${button}`).toBeLessThanOrEqual(columns)
    }
  }
})

test('cellsOf: control characters take no cell, a space and a no-break space take one', async () => {
  const table: [number, number][] = [
    [0x00, 0],
    [0x07, 0],
    [0x09, 0],
    [0x0a, 0],
    [0x0d, 0],
    [0x1b, 0],
    [0x1f, 0],
    [0x20, 1],
    [0x7e, 1],
    [0x7f, 0],
    [0x80, 0],
    [0x9f, 0],
    [0xa0, 1],
  ]
  for (const [code, cells] of table) expect(cellsOf(cp(code)), `U+${code.toString(16)}`).toBe(cells)
})

test('plain: no escape sequence, control or invisible character survives, and the text is cut at its limit', async () => {
  const same: [unknown, string][] = [
    ['abc', 'abc'],
    ['', ''],
    [undefined, ''],
    [null, ''],
    [5, '5'],
    [true, 'true'],
    [[], ''],
    [{}, '[object Object]'],
    ['  a  ', 'a'],
    ['a   b', 'a b'],
    ['a \u00a0 b', 'a b'],
    // escape sequences go before the control characters do, so no `[31m` is left over
    ['\u001b[31mred\u001b[0m', 'red'],
    ['\u001b[1;38;5;196mx', 'x'],
    ['\u001b[?25lx\u001b[?25h', 'x'],
    ['\u001b]0;title\u0007text', 'text'],
    ['\u001b]8;;http://x\u001b\\link\u001b]8;;\u001b\\', 'link'],
    ['a\u001bcb', 'acb'],
    ['\u001b', ''],
    ['x\u001b', 'x'],
    // controls become one space, invisible characters vanish
    ['a\nb\tc\rd', 'a b c d'],
    ['\u0000a\u0007b', 'a b'],
    ['a\u0085b\u2028c\u2029d', 'a b c d'],
    ['a\u007fb', 'a b'],
    ['a\u202eb\u202cc', 'abc'],
    ['a\u2066b\u2069c', 'abc'],
    ['a\u200bb\u200ec\u200fd', 'abcd'],
    ['a\ufeffb', 'ab'],
    ['a\u061cb', 'ab'],
    // the private-use planes (the Kitty placeholder U+10EEEE), the tag characters and the interlinear marks
    ['a\u{10eeee}b', 'ab'],
    ['a\u{f0000}b\u{10ffff}c', 'abc'],
    ['a\u{e0001}b\u{e007f}c', 'abc'],
    ['a\ufff9b\ufffbc', 'abc'],
    // what stays: the private use area of the BMP (icon fonts), the zero width joiner of an emoji, the variation selector
    ['a\ue000b', 'a\ue000b'],
    ['👨\u200d👩', '👨\u200d👩'],
    ['❤\ufe0f', '❤\ufe0f'],
    ['日本語', '日本語'],
    ['Ünïcödé', 'Ünïcödé'],
  ]
  for (const [input, out] of same) expect(plain(input), JSON.stringify(input)).toBe(out)
  expect(() =>
    plain({
      toString() {
        throw new Error('boom')
      },
    }),
  ).toThrow()

  // the limit counts code points, never splits one, and is 200 unless given
  expect(plain('x'.repeat(200))).toBe('x'.repeat(200))
  expect(plain('x'.repeat(201))).toBe('x'.repeat(199) + '…')
  expect([...plain('😀'.repeat(300))]).toHaveLength(200)
  expect(plain('😀'.repeat(300))).toBe('😀'.repeat(199) + '…')
  expect(plain('abcdef', 6)).toBe('abcdef')
  expect(plain('abcdefg', 6)).toBe('abcde…')
  expect(plain('abcdef', 1)).toBe('…')
  expect(plain('abcdef', 0)).toBe('')
  expect(plain('abcdef', -3)).toBe('')
  expect(plain('', 0)).toBe('')
  // what is removed is not counted: 150 escape sequences around 10 letters stay 10 letters
  expect(plain('\u001b[31m'.repeat(150) + 'x'.repeat(10), 20)).toBe('x'.repeat(10))
})

test('commandsOf: words as a shell reads them, a separator outside quotes ends a command', async () => {
  const table: [string, string[][]][] = [
    ['', []],
    [' ', []],
    [';;', []],
    ['a', [['a']]],
    ['a b  c', [['a', 'b', 'c']]],
    ['echo "a b" c', [['echo', 'a b', 'c']]],
    ["echo 'a;b' c", [['echo', 'a;b', 'c']]],
    ['echo "a && b"', [['echo', 'a && b']]],
    ['a && b || c; d | e & f', [['a'], ['b'], ['c'], ['d'], ['e'], ['f']]],
    ['a\nb', [['a'], ['b']]],
    ['(a; b)', [['a'], ['b']]],
    ['x `a` y', [['x'], ['a'], ['y']]],
    ['a\\ b', [['a b']]],
    [
      'cd app && \\\n  npm test',
      [
        ['cd', 'app'],
        ['npm', 'test'],
      ],
    ],
    ['FOO=1 \\\n  pytest', [['FOO=1', 'pytest']]],
    ['npm \\\ntest', [['npm', 'test']]],
    ['ab\\\ncd', [['abcd']]],
    ["echo 'a\\\nb'", [['echo', 'a\\\nb']]],
    ['echo "a\\"b"', [['echo', 'a"b']]],
    ["echo 'a\\b'", [['echo', 'a\\b']]],
    ['echo "abc', [['echo', 'abc']]],
    ['echo ""', [['echo', '']]],
    ['"pytest"', [['pytest']]],
    ['p"yt"est', [['pytest']]],
    [
      'npm test 2>&1 | tail -5',
      [
        ['npm', 'test'],
        ['tail', '-5'],
      ],
    ],
    // a redirection and what it names are no words, and end no command
    ['make 2>&1', [['make']]],
    ['make > log', [['make']]],
    ['make >> log 2>/dev/null', [['make']]],
    ['pytest &> log', [['pytest']]],
    ['pytest < in', [['pytest']]],
    ['pytest >| log', [['pytest']]],
    ['pytest > "a b" -x', [['pytest', '-x']]],
    ['pytest >\nls', [['pytest'], ['ls']]],
    ['cat <<< word', [['cat']]],
    ['echo a2>log', [['echo', 'a2']]],
    ['echo 2 > log', [['echo', '2']]],
    // what runs inside a process substitution is a command
    [
      'tee >(npm test)',
      [
        ['tee', '>'],
        ['npm', 'test'],
      ],
    ],
    // a here document is no command
    ['cat <<EOF\npytest\nEOF\nnpm test', [['cat'], ['npm', 'test']]],
    ["cat <<'EOF'\npytest\nEOF", [['cat']]],
    ['cat <<-EOF\n\tpytest\n\tEOF\nls', [['cat'], ['ls']]],
  ]
  for (const [line, commands] of table) expect(commandsOf(line), JSON.stringify(line)).toEqual(commands)
})

test('checkOf: a check is a command that starts a command, not a word in an argument, a string or a here document', async () => {
  const found: [string, string][] = [
    ['time pytest -x', 'pytest'],
    ['sudo make test', 'make test'],
    ['FOO=1 BAR=2 npm test', 'npm test'],
    ['env CI=1 npm test', 'npm test'],
    ['nohup pytest', 'pytest'],
    ['command pytest', 'pytest'],
    ['uv run pytest -x', 'pytest'],
    ['poetry run pytest', 'pytest'],
    ['pipenv run pytest', 'pytest'],
    ['bundle exec rspec', 'rspec'],
    ['pnpm exec eslint .', 'eslint'],
    ['bunx vitest', 'vitest'],
    ['echo hi; pytest -x', 'pytest'],
    ['(cd app; npm test)', 'npm test'],
    ['cd app && npm test -- --watch=false', 'npm test'],
    ['if pytest; then echo ok; fi', 'pytest'],
    ['npm test 2>&1 | tail -5', 'npm test'],
    ['"pytest"', 'pytest'],
    ['./node_modules/.bin/eslint src', 'eslint'],
    ['/usr/local/bin/pytest', 'pytest'],
    ['vendor/bin/phpunit', 'phpunit'],
    ['./gradlew test', 'gradlew test'],
    ['echo "x"; npm run build', 'npm run build'],
    ['cat <<EOF\nx\nEOF\nnpm test', 'npm test'],
  ]
  for (const [command, check] of found) expect(checkOf(command), command).toBe(check)
  const none = [
    'echo "run cargo test"',
    'echo run cargo test',
    'git commit -m "fix npm test"',
    "git commit -m 'npm test'",
    'grep -r pytest .',
    'grep -rn "npm test" src',
    'ls | grep jest',
    'cat tsc.log | grep error',
    'man npm test',
    'which pytest',
    'type tsc',
    'npm help test',
    'npm view jest',
    'pip install pytest',
    'brew install make',
    'npm install --save-dev jest',
    'cd pytest',
    'ls tsc',
    'cat <<EOF\npytest\nEOF',
    "cat <<'EOF'\nnpm test\nEOF",
    'echo $(date)',
    'FOO=pytest ls',
    'sudo ls',
    'time ls',
    'if true; then ls; fi',
    'echo "a; pytest"',
  ]
  for (const command of none) expect(checkOf(command), `"${command}"`).toBeNull()
})

test('layout: the label gives way before the bar, the note goes before the row would not fit, and a row always fits where it can', async () => {
  const note = (text: string | null) => [row('Write tests'), row('Write tests', 0, 2, text)]
  // the note is shown from 14 (margin, glyph, count, percent, gaps) + its width + 1 + 4 (label floor) + 10 (bar) columns
  expect(layout(note('npm test failed'), 44).showNote).toBe(true)
  expect(layout(note('npm test failed'), 43).showNote).toBe(false)
  expect(layout(note('needs you'), 38).showNote).toBe(true)
  expect(layout(note('needs you'), 37).showNote).toBe(false)
  expect(layout(note(null), 0).showNote).toBe(true)
  expect(layout(note(null), 1000).showNote).toBe(true)
  // a bar of 10 and a label of 4 are what is left at the smallest width that shows the note
  expect(layout(note('needs you'), 38)).toEqual({ label: 4, bar: 10, showNote: true })
  expect(layout(note(null), 28)).toEqual({ label: 4, bar: 10, showNote: true })
  expect(layout(note(null), 29)).toEqual({ label: 5, bar: 10, showNote: true })
  expect(layout(note(null), 27)).toEqual({ label: 4, bar: 10, showNote: true })

  // for every width the row fits, wherever it can: the label, the bar and the note together stay inside the width
  const sets = [note(null), note('npm test failed'), note('needs you'), [row('x'.repeat(500), 12, 99, 'needs you')], [row('日本語のタスク'), row('Done', 1, 1)]]
  for (const rows of sets) {
    for (let columns = 0; columns <= 300; columns++) {
      const l = layout(rows, columns)
      const count = Math.max(...rows.map(r => width(`${r.done}/${r.total}`)))
      const noteWidth = l.showNote ? Math.max(0, ...rows.map(r => (r.note ? width(r.note) + 1 : 0))) : 0
      const fixed = 2 + 1 + count + 4 + 4
      expect(l.label, `label at ${columns}`).toBeGreaterThanOrEqual(4)
      expect(l.bar, `bar at ${columns}`).toBeGreaterThanOrEqual(10)
      expect(l.bar, `bar at ${columns}`).toBeLessThanOrEqual(60)
      if (columns >= fixed + noteWidth + 4 + 10) expect(fixed + noteWidth + l.label + l.bar, `row at ${columns}`).toBeLessThanOrEqual(columns)
    }
  }
})

test('put: at most 20 lists and 500 tasks a list are kept, the oldest lists go first', async () => {
  const many = (n: number) => Array.from({ length: n }, (_, i) => list(`l${i}`, 1))
  // 19 others and the touched one are 20: nothing goes. 20 others and the touched one are 21: the oldest goes.
  expect(put(many(19), 'x', () => list('x', 1).tasks, TWENTY_SECONDS)).toHaveLength(20)
  const full = put(many(20), 'x', () => list('x', 1).tasks, TWENTY_SECONDS)
  expect(full).toHaveLength(20)
  expect(full.map(l => l.name)).toEqual([
    ...many(20)
      .slice(1)
      .map(l => l.name),
    'x',
  ])
  expect(put(many(60), 'x', () => list('x', 1).tasks, TWENTY_SECONDS).map(l => l.name)).toEqual([
    ...many(60)
      .slice(41)
      .map(l => l.name),
    'x',
  ])
  // touching a list that is held does not count it twice
  const again = put(many(20), 'l5', tasks => tasks, TWENTY_SECONDS)
  expect(again).toHaveLength(20)
  expect(again.at(-1)?.name).toBe('l5')
  expect(again[0]?.name).toBe('l0')
  // the tasks of one list
  expect(put([], 'a', () => list('a', 499).tasks, TWENTY_SECONDS)[0]?.tasks).toHaveLength(499)
  expect(put([], 'a', () => list('a', 500).tasks, TWENTY_SECONDS)[0]?.tasks).toHaveLength(500)
  expect(put([], 'a', () => list('a', 501).tasks, TWENTY_SECONDS)[0]?.tasks).toHaveLength(500)
  expect(put([], 'a', () => list('a', 5000).tasks, TWENTY_SECONDS)[0]?.tasks.at(-1)?.id).toBe('a499')
})

test('checksOf: every check of a line once and in order, and the failure that names them', async () => {
  expect(checksOf('npm run build && npm test')).toEqual(['npm run build', 'npm test'])
  expect(checksOf('cd app && npm test')).toEqual(['npm test'])
  expect(checksOf('npm test; npm test')).toEqual(['npm test'])
  expect(checksOf('echo hi | grep pytest')).toEqual([])
  expect(checksOf('cd app && \\\n  npm test')).toEqual(['npm test'])
  expect(checksOf('npm run build && \\\n  npm test')).toEqual(['npm run build', 'npm test'])
  expect(checksOf('')).toEqual([])
  expect(checkOf('npm run build && npm test')).toBe('npm run build')

  // the exit code is one for the whole line: with several checks only `check` is told, with one its name
  expect(failureKey(['npm test'])).toBe('npm test')
  expect(failureLabel('npm test')).toBe('npm test')
  expect(failureKey(['npm run build', 'npm test'])).toBe('npm run build + npm test')
  expect(failureLabel('npm run build + npm test')).toBe('check')

  // a line that exited with 0 passed all its checks: it takes away a failure whose checks were all among them, and no other
  expect(hasPassed('npm test', ['npm test'])).toBe(true)
  expect(hasPassed('npm test', ['npm run build', 'npm test'])).toBe(true)
  expect(hasPassed('npm run build + npm test', ['npm test'])).toBe(false)
  expect(hasPassed('npm run build + npm test', ['npm run build', 'npm test'])).toBe(true)
  expect(hasPassed('npm test', [])).toBe(false)
  expect(hasPassed('npm test', ['pytest'])).toBe(false)
})

test('checksOf: the rest of the line that opens a here document is read, its body is not', async () => {
  const table: [string, string[]][] = [
    // the check on the line of the opener
    ['cat <<EOF > f && npm test\nbody\nEOF', ['npm test']],
    ['python - <<EOF && npm test\nprint(1)\nEOF', ['npm test']],
    // an empty body, a body that names a check, a here-string that is no here document
    ['cat <<EOF\nEOF\nnpm test', ['npm test']],
    ['cat <<EOF\nnpm test\nEOF', []],
    ['cat <<< "EOF"\nnpm test\nEOF', ['npm test']],
    // two here documents, then a check
    ['cat <<A\nx\nA\ncat <<B\npytest\nB\nnpm test', ['npm test']],
    // a line of the body that only starts like the delimiter ends nothing, an opener inside the body is body
    ['cat <<EOF\nEOFX\nnpm test\nEOF', []],
    ["cat >s.sh <<'EOF'\nrun <<INNER && npm test\nbody\nINNER\nEOF", []],
    // no limit on how many here documents or how long a delimiter: the body after them is still no command
    [`${'cat <<A\nx\nA\n'.repeat(60)}cat <<L\nnpm test\nL`, []],
    [`cat <<${'d'.repeat(70)}\nnpm test\n${'d'.repeat(70)}`, []],
    // no terminator and no line break after the opener: the text stays as it is
    ['cat <<EOF\nnpm test', ['npm test']],
    ['cat <<EOF', []],
  ]
  for (const [line, checks] of table) expect(checksOf(line), JSON.stringify(line)).toEqual(checks)
})

test('commandsOf: a line made to cost time is read in time', async () => {
  // A single pattern that backtracked over the delimiter and scanned on for every opener took 2 seconds for the first of these (64 KB).
  const lines = [
    `<<${'a'.repeat(65536)}\n`,
    '<<a\n'.repeat(16000),
    Array.from({ length: 20000 }, (_, i) => `<<d${i}\n`).join(''),
    '<<a '.repeat(250000),
    'cat <<A\nx\nA\n'.repeat(100000),
    `${'<<a'.repeat(20000)}\n${'x\n'.repeat(5000)}`,
  ]
  for (const line of lines) {
    const started = Date.now()
    commandsOf(line)
    expect(Date.now() - started, `${line.length} characters`).toBeLessThan(500)
  }
})

test('ranAndFailed: a command that exited with a code counts, one that was cut off or never ran does not', async () => {
  // measured: the tool answers an interrupt and a timeout with the code of the signal and one more line
  const failed = ['Exit code 1\nboom', 'Exit code 254', 'Exit code 1\nrun\nCommand timed out after 5s in a test']
  const other = [
    'Exit code 137\n[Request interrupted by user for tool use]',
    'Exit code 143\nCommand timed out after 1s',
    'Exit code 0',
    '<tool_use_error>Blocked: sleep 60 followed by: false.',
    'ok',
    '',
    undefined,
    null,
    42,
  ]
  for (const text of failed) expect(ranAndFailed(text), JSON.stringify(text)).toBe(true)
  for (const text of other) expect(ranAndFailed(text), JSON.stringify(text)).toBe(false)
})

test('the mod hooks seven events, and of your messages only the queue: no prompt door and no other door of the session', async () => {
  // The README (Privacy) promises it. The queue carries the notifications of tasks, and also a prompt typed while an answer runs. A hook on
  // `prompt.edit` or `prompt.submit`, or on `session.append` for every door, would hand the mod more and must fail here first.
  // `agent.spawn` carries the prompt Claude gives a subagent, which the mod does not read.
  const hooks: [string, unknown][] = []
  register(
    ((event: string, matcher: unknown) => {
      hooks.push([event, matcher])
    }) as never,
    {} as never,
  )
  expect([...new Set(hooks.map(([event]) => event))].sort()).toEqual([
    'agent.spawn',
    'classic.Stop',
    'command.run',
    'session.append',
    'session.start',
    'tool.call',
    'ui.render',
  ])
  expect(hooks.filter(([event]) => event === 'session.append').map(([, matcher]) => matcher)).toEqual([{ door: 'queue' }])
})

test('the queue hook answers with what `next` answered, also when its own work fails', async () => {
  // The kit skips a hook that answers with anything else and hands the answer beneath up in its place, so only a direct call sees it.
  let onQueue: ((...args: unknown[]) => Promise<unknown>) | undefined
  register(
    ((event: string, _: unknown, hook: typeof onQueue) => {
      if (event === 'session.append') onQueue = hook
    }) as never,
    {} as never,
  )
  const answer = { uuid: 'beneath' }
  // a notification, so that the hook writes its state, which fails on an engine without one
  const row = { message: { content: [{ type: 'text', text: endText('b1') }] } }
  expect(await onQueue!({}, row, async () => answer)).toBe(answer)
})

test('put: a change that answers null leaves every list as it was, the list is not touched', () => {
  const all = [list('a', 1, { doneAt: 5, isHidden: true }), list('b', 1)]
  expect(put(all, 'a', () => null, TWENTY_SECONDS)).toBe(all)
  expect(put([], 'a', () => null, TWENTY_SECONDS)).toEqual([])
})

test('issue: numbers rise within a millisecond and start from the clock, so after a reload a stored `seq` never beats a new call', () => {
  const start = Date.now()
  const [a, b, c] = [issue(), issue(), issue()]
  // The module counter starts again from 0 when the mod is loaded again, the stored `seq` of the tasks does not: the clock is what both share.
  expect(a).toBeGreaterThanOrEqual(start)
  expect(b).toBeGreaterThan(a)
  expect(c).toBeGreaterThan(b)
})

// What `itemsOf` says about a task, without the id and the starter.
const rows = (tasks: unknown) => itemsOf(tasks).map(({ label, type }) => ({ label, type }))

test('itemsOf: every entry is kept with its id, label and kind, in the order of the host', () => {
  const tasks = [
    { id: 'a', type: 'shell', description: 'First' },
    { id: 'b', type: 'subagent', description: 'Second' },
    { type: 'shell', description: 'Third' },
  ]
  expect(itemsOf(tasks)).toEqual([
    { id: 'a', label: 'First', type: 'shell', startedBy: null },
    { id: 'b', label: 'Second', type: 'subagent', startedBy: null },
    { id: null, label: 'Third', type: 'shell', startedBy: null },
  ])
})

test('itemsOf: an empty list, a missing field and a non-list are all an empty list', () => {
  for (const odd of [[], undefined, null, 'x', 5, {}, { length: 1 }]) expect(itemsOf(odd), JSON.stringify(odd)).toEqual([])
})

test('itemsOf: a missing, empty or blank description is no label, and the command is not taken in its place', () => {
  const none = [{ type: 'shell' }, { type: 'shell', description: '' }, { type: 'shell', description: '   ' }, { type: 'shell', description: undefined }]
  expect(rows(none).map(i => i.label)).toEqual([null, null, null, null])
  const only = itemsOf([{ type: 'shell', command: 'curl -H "Authorization: secret" host' }])
  expect(rows(only)).toEqual([{ label: null, type: 'shell' }])
  expect(JSON.stringify(only)).not.toContain('secret')
})

test('itemsOf: a description that equals the command is no label, one that differs from it is', () => {
  const command = 'curl -H "Authorization: secret" host'
  const echoed = itemsOf([{ type: 'shell', description: command, command }])
  expect(rows([{ type: 'shell', description: command, command }])).toEqual([{ label: null, type: 'shell' }])
  expect(JSON.stringify(echoed)).not.toContain('secret')
  // Compared as they come: cleaned first, a command over several lines would no longer equal itself.
  const lines = 'curl \\\n  -H "Authorization: secret" host'
  expect(rows([{ type: 'shell', description: lines, command: lines }])).toEqual([{ label: null, type: 'shell' }])
  expect(rows([{ type: 'shell', description: 'Fetch the status', command }])).toEqual([{ label: 'Fetch the status', type: 'shell' }])
})

test('itemsOf: a description that reads like the kind is still a label', () => {
  expect(rows([{ type: 'shell', description: 'shell' }])).toEqual([{ label: 'shell', type: 'shell' }])
})

test('itemsOf: a description is made safe and cut at 200 characters, a kind at TYPE_MAX', () => {
  expect(TYPE_MAX).toBe(12)
  const long = itemsOf([{ type: 'verylongtypename', description: 'x'.repeat(300) }])[0]!
  expect(long.type).toBe('verylongtyp…')
  expect([...long.label!]).toHaveLength(200)
  expect(long.label!.endsWith('…')).toBe(true)
  expect(rows([{ type: 'sh\u001b[31mel\nl', description: 'a\u001b[31mb\nc\u202ed' }])).toEqual([{ label: 'ab cd', type: 'shel l' }])
  expect(rows([{ type: 'abcdefghijkl', description: 'd' }])[0]!.type).toBe('abcdefghijkl')
})

test('itemsOf: an entry without a kind is a task, an entry that is no object does not count', () => {
  const bare = { label: null, type: 'task' }
  expect(rows([{}, { type: '' }, { type: '  ' }, { type: undefined }, { type: 'shell' }])).toEqual([bare, bare, bare, bare, { label: null, type: 'shell' }])
  expect(itemsOf([null, 5, 'shell', undefined])).toEqual([])
  expect(rows([null, { type: 'shell', description: 'A' }])).toEqual([{ label: 'A', type: 'shell' }])
})

test('itemsOf: kinds named like members of Object are kinds like any other', () => {
  const tasks = [{ type: 'constructor' }, { type: '__proto__' }, { type: 'toString' }]
  expect(rows(tasks).map(i => i.type)).toEqual(['constructor', '__proto__', 'toString'])
})

test('endOf: a notification with a status is the end of its task, whatever the word, and a stop only when it says killed', () => {
  expect(endOf(notifications.shellEnd)).toEqual({ id: 'b2dwzifl9', isStopped: false })
  expect(endOf(notifications.agentWaiting)).toEqual({ id: 'a9f802ea2e3941d90', isStopped: false })
  expect(endOf(notifications.agentKilled)).toEqual({ id: 'a04ede4b3daf7835a', isStopped: true })
  for (const status of ['completed', 'failed', 'exploded']) expect(endOf(endText('b1', status)), status).toEqual({ id: 'b1', isStopped: false })
})

test('endOf: without a status only the expiry or stop of a monitor at the start of its event is an end', () => {
  expect(endOf(notifications.monitorExpired)).toEqual({ id: 'bk1m033n7', isStopped: false })
  expect(endOf(notifications.monitorExpiredSilent)).toEqual({ id: 'bgh5vefvg', isStopped: false })
  expect(endOf(notifications.monitorStopped)).toEqual({ id: 'bstop1234', isStopped: false })
  const output = (event: string) => notifications.monitorOutput.replace('<event>tick</event>', `<event>${event}</event>`)
  for (const event of ['tick', '<status>completed</status>', 'log: [Monitor expired after 30s', '&lt;status&gt;completed&lt;/status&gt;'])
    expect(endOf(output(event)), event).toBeNull()
  expect(endOf(notifications.monitorOutput.replace('fg-monitor', '[Monitor expired after '))).toBeNull()
  // the status is read from the head only
  expect(endOf(output('x</event>\n<status>completed</status>'))).toBeNull()
})

test('endOf: text that is no notification, or one without an id or a summary, is no end', () => {
  const inside = `look at this: ${notifications.shellEnd}`
  const report = `${notifications.agentReport}\n<task-id>b1</task-id>\n<status>completed</status>\n<summary>x</summary>`
  const cut = '<task-notification>\n<status>completed</status>\n<summary>x</summary>'
  const headOnly = '<task-notification>\n<task-id>b1</task-id>\n<status>completed</status>'
  for (const text of ['fix the build', inside, report, cut, headOnly, '<task-notification>', '', undefined, null, 5])
    expect(endOf(text), JSON.stringify(text)).toBeNull()
})

test('withoutTask: takes the task, and with a killed or stopped one the shells and monitors its subagent started', () => {
  const task = (id: string | null, type: string, startedBy: string | null = null) => ({ id, type, startedBy, label: null as string | null })
  const all = [
    task('agent', 'subagent'),
    task('s', 'shell', 'agent'),
    task('m', 'monitor', 'agent'),
    task('child', 'subagent', 'agent'),
    task('main', 'shell'),
    task(null, 'shell'),
  ]
  const ids = (tasks: typeof all) => tasks.map(t => t.id)
  expect(ids(withoutTask(all, 'agent', false))).toEqual(['s', 'm', 'child', 'main', null])
  expect(ids(withoutTask(all, 'agent', true))).toEqual(['child', 'main', null])
  expect(ids(withoutTask(all, 'unknown', true))).toEqual(ids(all))
})

test('labelIn: whole when it fits, cut with an ellipsis and not padded when not, nothing under LABEL_MIN cells', () => {
  expect(LABEL_MIN).toBe(4)
  expect(labelIn('abcd', 4)).toBe('abcd')
  expect(labelIn('abcde', 4)).toBe('abc…')
  expect(labelIn('abcdefgh', 3)).toBeNull()
  expect(labelIn('abcdefgh', -5)).toBeNull()
  // a wide character that does not fit leaves no padding behind
  expect(labelIn('ab漢字漢字', 5)).toBe('ab漢…')
})

test('rowShapeOf: the description gives way first, then the kind to one cell, +N never', () => {
  const item = { label: 'a long description', type: 'shell' }
  expect(rowShapeOf(item, 0, 100)).toEqual({ label: 'a long description', type: 'shell', kindInPlace: false })
  expect(rowShapeOf(item, 0, 20)).toEqual({ label: 'a long de…', type: 'shell', kindInPlace: false })
  expect(rowShapeOf(item, 0, 11)).toEqual({ label: null, type: 'shell', kindInPlace: false })
  expect(rowShapeOf(item, 0, 5)).toEqual({ label: null, type: '…', kindInPlace: false })
  expect(rowShapeOf({ label: null, type: 'shell' }, 0, 100)).toEqual({ label: null, type: 'shell', kindInPlace: true })
})

// Lines of real tools in which a run failed, one or more for every form the mod knows.
const FAILED_OUTPUT = [
  '7 failed, 79 passed in 0.20s',
  '1 failed in 0.12s',
  '      Tests  1 failed | 56 passed (57)',
  'FAILED | 0 passed | 1 failed (2ms)',
  '47 cases: 46 passed, 1 failed, 0 skipped',
  '  1 failing',
  ' 2 fail',
  '1 error in 0.12s',
  '2 passed, 1 error in 0.12s',
  'FAIL',
  'FAIL\tx/y\t0.2s',
  '--- FAIL: TestA (0.01s)',
  ' FAIL  src/a.test.ts > b',
  '\u001b[31mFAIL\u001b[39m src/a.test.ts',
  'FAILED tests/a.py::b',
  'FAILED (errors=2)',
  '(fail) a [1ms]',
  'ℹ fail 1',
  'test result: FAILED. 8 passed',
  'error[E0425]: x',
  'error: could not compile `a`',
  'test result: ok. 1 passed; 0 failed\nerror: 1 target failed:\n    `--lib`',
  'error: test failed, to rerun pass `--lib`',
  'error: Type checking failed.',
  'src/a.ts(1,2): error TS2322: x',
  'a/b.go:87:23: undefined: x',
  'vet: a.go: x',
  '✘ Found 1 error:',
  'Found 1 error.',
  'Found 2 errors (1 fixed, 1 remaining).',
  'Found 2 problems\nChecked 1 file',
  '✘ Validation failed',
  '✖ 1 problem (1 error, 0 warnings)',
  '1 error, 0 warnings, 0 informations',
  'make: *** [test] Error 1',
  'make[2]: *** [all] Error 2',
  'npm error code ENOENT',
  '[ELIFECYCLE] Command failed with exit code 1.',
  'claude plugin test: /x: no hooks module to load; there is no hooks/hooks.json naming one',
  '[warn] Code style issues found in the above file. Run Prettier with --write to fix.',
  'Error occurred when checking code style in the above file.',
  '✖ failing tests:',
  'error: script "build" exited with code 1',
  'error Command failed with exit code 1.',
  '  × Some errors were emitted while running checks.',
  '  1 failed\n    f.spec.js:1:49 › x ──────\n  1 passed (520ms)',
  '  1 failed',
  'Error: No tests found',
  'error: Could not resolve: "./missing"',
  'NO TESTS RAN',
  '\t Executed 1 test, with 1 failure (0 unexpected) in 0.078 (0.079) seconds\n✔ Test run with 0 tests in 0 suites passed after 0.001 seconds.',
  '✘ Test run with 1 test in 0 suites failed after 0.001 seconds with 1 issue.',
  "/x/Sources/L/L.swift:1:28: error: cannot convert return expression of type 'String' to return type 'Int'",
  'error: fatalError',
  '2 examples, 1 failure',
  '0 examples, 0 failures, 1 error occurred outside of examples',
  'Failed examples:',
  './a.go:3:23: cannot use "x" (untyped string constant) as int value in return statement (compile)',
  'a.go:5:6: func a is unused (U1000)',
  // the line above the tests that passed
  ' Test Files  1 failed | 1 passed (2)\n      Tests  1 passed (1)\n   Start at  22:37:36',
  'Test Suites: 1 failed, 1 passed, 2 total\nTests:       1 passed, 1 total',
  'FAIL Required test coverage of 100% not reached. Total coverage: 75.00%\n1 passed in 0.02s',
]
// Lines that say a run passed: each one, printed after a failure, is the last result.
const PASSED_OUTPUT = [
  '4 passed in 0.1s',
  '  1 passing (1ms)',
  'ok  \tx/y\t0.2s',
  'OK',
  'OK (skipped=1)',
  ' 0 fail',
  'ℹ fail 0',
  '# fail 0',
  'test result: ok. 0 passed; 0 failed',
  '    Finished `dev` profile',
  'All checks passed!',
  'Found 2 errors (2 fixed, 0 remaining).',
  'Success: no issues found in 1 source file',
  '0 errors, 0 warnings, 0 informations',
  '✔ Validation passed',
  ' Test Files  1 passed (1)\n      Tests  99 passed (99)',
  'All matched files use Prettier code style!',
  'Checked 1 file in 3ms. No fixes applied.',
  '\t Executed 1 test, with 0 failures (0 unexpected) in 0.002 (0.003) seconds',
  '✔ Test run with 1 test in 0 suites passed after 0.001 seconds.',
  'Build complete! (0.12s)',
  '1 example, 0 failures',
  'Done in 0.03s.',
  'Running 3 tests using 1 worker\n  3 passed (1.2s)',
]
// Text that only looks like a failure.
const NO_FAILURE = [
  '',
  undefined,
  3,
  '31 cases: 31 passed, 0 failed, 0 skipped, 19 expected to fail in 2s',
  '1 passed, 1 xfailed in 1s',
  'Error: no config',
  '\tFail   // it did not arrive',
  'failed=""',
  'runs=40 failed=0',
  '3 chunks failed to load',
  'upload: 2 failed, retrying',
  '✖ 3 problems (0 errors, 3 warnings)',
  'config_test.go:226: x',
  // of a very long output only the start arrives
  '<persisted-output>\n1 failed in 0.1s',
]

test('resultOf: every form of a failed run is told, the last result counts, look-alikes tell nothing', () => {
  for (const text of FAILED_OUTPUT) expect(resultOf(text), JSON.stringify(text)).toBe('failed')
  for (const end of PASSED_OUTPUT) expect(resultOf(`1 failed, 3 passed in 0.1s\n${end}`), JSON.stringify(end)).toBe('passed')
  for (const text of NO_FAILURE) expect(resultOf(text), JSON.stringify(text)).not.toBe('failed')
  // no result line at all is not the same as a pass
  expect(resultOf('')).toBeNull()
  expect(resultOf('<persisted-output>\n4 passed')).toBeNull()
})

// Whether the output of a passing exit code is read: it is, when a failure printed by it makes the verdict.
const isRead = (command: string) => verdictOf({ command, isError: false, hidden: undefined, text: '1 failed in 0.1s' }) === 'failed'

test('verdictOf: the text is read only where another command can hide the exit code of a check', () => {
  const read = ['pytest | tail', 'pytest; date', 'pytest || true', 'pytest 2>&1 | tail', 'pytest | tail; go vet ./...', 'pytest; pytest', 'pytest &']
  const unread = ['pytest', 'cd app && pytest', 'pytest 2>&1', 'pytest &> log', 'pytest > log', 'pytest < in', 'pytest >&2', 'echo a >(cat) && pytest']
  for (const command of read) expect(isRead(command), command).toBe(true)
  for (const command of unread) expect(isRead(command), command).toBe(false)
})

test('resultOf: a new run of Playwright is not read as the rest of the run before it', () => {
  expect(resultOf('  1 failed\n    f.spec.js:1:49 › x\nRunning 1 test using 1 worker\n  1 passed (270ms)')).toBe('passed')
})

test('resultOf: a pattern made to cost time is read in time', () => {
  const lines = [
    '1 failed '.repeat(3400),
    '1 failed' + ' '.repeat(30000) + 'x',
    '1 examples, ' + '1'.repeat(30000),
    '1 examples, ' + '1 '.repeat(15000),
    'Found 1 error ' + '0 remaining '.repeat(2500),
    'Found 1 errors ('.repeat(1900),
    '.go:1:1: '.repeat(3300),
    'a.go:1:1: ' + '('.repeat(30000),
    '.swift:1:'.repeat(3300),
    '\u001b['.repeat(15000),
    '\u001b[' + '1;'.repeat(15000),
    'passed ('.repeat(3700),
    ' passed (' + '1.'.repeat(15000),
    'Done in ' + '1'.repeat(30000),
    '\n'.repeat(30000),
  ]
  for (const text of lines) {
    const started = Date.now()
    resultOf(text)
    resultOf(`  1 failed\n${text}`)
    expect(Date.now() - started, text.slice(0, 20)).toBeLessThan(500)
  }
})

test('readingOf: a command line made to cost time is read in time', () => {
  const lines = [
    'a '.repeat(15000),
    'a;'.repeat(15000),
    'a&'.repeat(15000),
    '1>'.repeat(15000),
    '1'.repeat(30000) + '>x',
    '>'.repeat(30000),
    'npx '.repeat(7500),
    'A=1 '.repeat(7500) + 'pytest',
    'pytest;' + 'sed -' + 'a'.repeat(30000) + ';pytest',
    'node ' + '--import x '.repeat(2700),
    'python3 ' + '-u '.repeat(10000) + '-m pytest',
    'npm ' + '--x '.repeat(7500),
  ]
  for (const line of lines) {
    const started = Date.now()
    readingOf(line)
    expect(Date.now() - started, line.slice(0, 20)).toBeLessThan(500)
  }
})

// A run whose tests all passed and that failed all the same: the coverage below its limit, an error outside any test. The lines are
// printed as the tools print them, around the line with the tests that passed.
const FAILED_ALL_THE_SAME: [string, string][] = [
  ['vitest coverage', '      Tests  1 passed (1)\n   Start at  10:00:00\nERROR: Coverage for functions (33.33%) does not meet global threshold (99%)'],
  ['vitest unhandled error', ' Test Files  1 passed (1)\n      Tests  2 passed (2)\n     Errors  1 error\n   Start at  10:00:00'],
  [
    'jest coverage',
    'Jest: Coverage for functions (50%) does not meet "global" threshold (99%)\nTest Suites: 1 passed, 1 total\nTests:       1 passed, 1 total\nSnapshots:   0 total\nRan all test suites.',
  ],
  ['node coverage', 'ℹ pass 1\nℹ fail 0\nℹ duration_ms 43.9\nℹ Error: 50.00% function coverage does not meet threshold of 99%.\nℹ start of coverage report'],
]

test('resultOf: a run that failed with every test passed is failed, until a new run passes', () => {
  for (const [tool, text] of FAILED_ALL_THE_SAME) {
    expect(resultOf(text), tool).toBe('failed')
    expect(resultOf(`${text}\n4 passed in 0.1s`), `${tool}, then another run`).toBe('passed')
    expect(resultOf(`${text}\nTest Suites: 1 passed, 1 total\nTests:       1 passed, 1 total`), `${tool}, then jest`).toBe('passed')
  }
})

const piped = (command: string, text: string) => verdictOf({ command, isError: false, hidden: undefined, text })

test('verdictOf: a program of a check that the shell or Python does not find is a failed run', () => {
  const missing: [string, string][] = [
    ['timeout 120 pnpm exec vitest run 2>&1 | tail -80', '(eval):1: command not found: timeout'],
    ['pnpm test | tail -5', 'zsh:1: command not found: pnpm'],
    ['pnpm test | tail -5', 'bash: line 1: pnpm: command not found'],
    ['vitest run | tail -5', '/bin/sh: vitest: command not found'],
    ['pnpm test | tail -5', 'sh: 1: pnpm: not found'],
    ['python3 -m pytest -q | tail -5', '/usr/bin/python3: No module named pytest'],
    ['cd app && uv run pytest | tail -5', '(eval):1: command not found: uv'],
    ['pytest | tail -5', '4 passed in 0.1s\n(eval):1: command not found: pytest'],
  ]
  for (const [command, text] of missing) expect(piped(command, text), text).toBe('failed')
})

test('verdictOf: another missing program, a look-alike or a later pass is no failed run', () => {
  const other: [string, string][] = [
    ['pytest | tail -5; foo', '(eval):1: command not found: foo'],
    ['timeout 5 foo; pytest | tail -5', '(eval):1: command not found: timeout'],
    ['pytest | tail -5', '(eval):1: command not found: py'],
    ['pytest | tail -5', 'command not found: pytest -s=nb'],
    ['pytest | tail -5', '(eval):1: command not found: pytest -s=nb'],
    ['pytest | tail -5', 'log: bash: line 1: pytest: command not found'],
    ['pytest | tail -5', 'log: zsh:1: command not found: pytest'],
    ['pytest | tail -5', "ModuleNotFoundError: No module named 'pytest'"],
    ['python3 -m pytest | tail -5', "/usr/bin/python3: No module named 'pytest'"],
    ['python3 -m pytest | tail -5', '/usr/bin/python3: No module named yaml'],
    ['pytest tests | tail -5', '/usr/bin/python3: No module named tests'],
    ['pytest | tail -5', '(eval):1: command not found: pytest\n4 passed in 0.1s'],
  ]
  for (const [command, text] of other) expect(piped(command, text), `${command}: ${text}`).toBe('passed')
  // side by side the results come in no order
  expect(piped('pytest & npm test', '(eval):1: command not found: pytest\n4 passed in 0.1s')).toBe('failed')
  expect(piped('cd app && pytest', '(eval):1: command not found: pytest')).toBe('passed')
})

test('checksOf: timeout with its options and its duration stands before the check', () => {
  for (const line of ['timeout 60 pytest', 'timeout -k 5 -s KILL 1m pytest', 'gtimeout --foreground --kill-after=5 60 pytest'])
    expect(checksOf(line), line).toEqual(['pytest'])
  for (const line of ['timeout 60', 'timeout', 'timeout pytest']) expect(checksOf(line), line).toEqual([])
})

test('verdictOf: output made to cost time is read in time', () => {
  const lines = ['/'.repeat(30000), 'sh: ' + '1: '.repeat(10000), 'bash: ' + 'a'.repeat(30000), '/python'.repeat(4000), '(eval):' + '1'.repeat(30000)]
  for (const text of lines) {
    const started = Date.now()
    piped('python3 -m pytest | tail -5', text)
    expect(Date.now() - started, text.slice(0, 20)).toBeLessThan(500)
  }
})

const ended = (command: string, code: number, text = '', hidden?: unknown) =>
  verdictOf({ command, isError: code !== 0, hidden, text: code === 0 ? text : `Exit code ${code}\n${text}` })

test('verdictOf: a check that timeout may have cut off neither failed nor passed', () => {
  // behind a pipe nothing tells how the run ended
  for (const line of ['timeout 60 pytest | tail -5', 'gtimeout -k 5 60 pytest | tail -5', 'timeout 60 tsc | head', 'A=1 timeout 60 pytest; date'])
    expect(ended(line, 0), line).toBeNull()
  expect(ended('pytest | tail -5', 0)).toBe('passed')
  expect(ended('timeout 60 pytest | tail -5', 0, '4 passed in 0.1s')).toBe('passed')
  // the codes of timeout, where the exit code answers
  for (const code of [124, 137]) {
    for (const line of ['timeout 60 pytest', 'cd app && gtimeout 60 pytest', 'timeout 60 pytest | tail -5'])
      expect(ended(line, code), `${line}: ${code}`).toBeNull()
    expect(ended('pytest', code), `${code}`).toBe('failed')
    expect(ended('pytest -k timeout', code), `${code}`).toBe('failed')
    expect(ended('pytest; timeout 5 sleep 9', code), `${code}`).toBe('failed')
    expect(ended('timeout 60 pytest | tail -5', code, '1 failed in 0.1s'), `${code}`).toBe('failed')
    expect(ended('timeout 60 pytest', code, '', 'tests'), `${code}`).toBe('failed')
  }
  expect(ended('timeout 60 pytest', 1)).toBe('failed')
  expect(ended('timeout 60 pytest', 1240)).toBe('failed')
  expect(ended('timeout 60 pytest', 0)).toBe('passed')
  expect(ended('timeout 60 pytest | tail -5', 0, '', 'tests')).toBe('failed')
})

test('checksOf: the body of a shell function counts where the function is called', () => {
  const called = [
    't() { pytest; }; t',
    't () {\n  pytest\n}\nt',
    'function t { pytest; }; t',
    'function t() { pytest; }; t',
    't() ( pytest ); t',
    'function t ( pytest ); t',
    't()\n{ pytest; }; t',
    'function t\n{ pytest; }; t',
    't()\n(\n  pytest\n)\nt',
    't() { pytest; }; FOO=1 t a',
    't() { pytest; }; if t; then echo; fi',
    't() { pytest; }; ! t',
    't() { pytest; }; time t',
    't() { pytest; }; t | tail',
    't() { pytest; }; x=$(t)',
    't() { pytest; }; t &',
    '{ t() { pytest; }; t; }',
    'u() { pytest; }; t() { u; }; t',
    't() { u() { pytest; }; u; }; t',
    't() { { echo; }; if x; then { pytest; }; fi; }; t',
  ]
  for (const line of called) expect(checksOf(line), JSON.stringify(line)).toEqual(['pytest'])
  // the call stands where the function ran: the change between two calls is seen
  expect(readingOf("t() { pytest | tail; }; t; sed -i '' s/a/b/ x; t").order).toBe('rerun')
  expect(readingOf('t() { pytest; }; t').isExitHonest).toBe(true)
})

test('checksOf: a function with no call to be seen in the line is read where it is defined', () => {
  const unseen = [
    't() { pytest; }',
    'function t { echo; pytest; }',
    't() ( pytest )',
    't() { pytest; }; echo "result: $(t)"',
    't() { pytest; }; out="$(t)"; echo "$out"',
    't() { pytest; }; trap t EXIT',
    't() { pytest; }; eval t',
    't() { pytest; }; bash -c t',
    't() { pytest; }; echo a | xargs t',
    't() { pytest; }; for x in t; do $x; done',
    't; t() { pytest; }',
    'a() { pytest; }; b() { a; }; trap b EXIT',
  ]
  for (const line of unseen) expect(checksOf(line), JSON.stringify(line)).toEqual(['pytest'])
  // read as before: with the words of the definition, so the exit code is not that of the check
  expect(readingOf('t() { pytest; }; echo "$(t)"').isExitHonest).toBe(false)
  expect(piped('t() { pytest | tail -3; }; echo "result: $(t)"', '1 failed in 0.1s')).toBe('failed')
  // as it is written, the first command behind `function t {` is not read
  expect(checksOf('function t { pytest; }; trap t EXIT')).toEqual([])
  // also one inside a function that is called twice stays there once
  expect(readingOf('o() { i() { pytest; }; }; o; o').hasSeveralChecks).toBe(false)
  // a definition on the same line as the opening of the function around it
  expect(checksOf('function a { function b { echo; pytest; }; go vet; }; a')).toEqual(['pytest', 'go vet'])
  // of two definitions of one name, the one that is called stands at its call, the other where it is
  expect(checksOf('t() { pytest; }; t() { go vet; }; t; tsc')).toEqual(['pytest', 'go vet', 'tsc'])
  expect(checksOf('t() { pytest; }; t; tsc; t() { go vet; }')).toEqual(['pytest', 'tsc', 'go vet'])
})

test('checksOf: a program that starts a program is no call, and inside its own body the name is the program', () => {
  for (const runner of ['command', 'sudo', 'env', 'nohup', 'nice', 'exec', 'timeout 5'])
    expect(checksOf(`npm() { pytest; }; npm run lint; ${runner} npm test`), runner).toEqual(['pytest', 'npm test'])
  expect(checksOf('npm() { command npm "$@"; }; npm test')).toEqual(['npm test'])
  expect(checksOf('npm() { npm "$@"; }; npm test')).toEqual(['npm test'])
  expect(checksOf('t() { t; pytest; }; t')).toEqual(['pytest'])
  expect(checksOf('a() { b; }; b() { a; pytest; }; a')).toEqual(['pytest'])
})

test('checksOf: every "$@" in a body stands for the words of the call', () => {
  expect(checksOf('npm() { command npm "$@" | cat; }; npm test')).toEqual(['npm test'])
  expect(checksOf('retry() { "$@" || "$@"; }; retry npm test')).toEqual(['npm test'])
  expect(readingOf('retry() { "$@" || "$@"; }; retry npm test').hasSeveralChecks).toBe(true)
  expect(checksOf('t() { go "$@" ./...; }; t vet')).toEqual(['go vet'])
  expect(checksOf('run() { echo "$1"; "$@"; }; run npm test')).toEqual(['npm test'])
  expect(checksOf('t() { go "$@"; }; t vet ./...')).toEqual(['go vet'])
  expect(checksOf('t() ( cd x && go $@ ); t test')).toEqual(['go test'])
  expect(checksOf('a() { b "$@"; }; b() { go "$@"; }; a build')).toEqual(['go build'])
  expect(checksOf('t() { "$@"; }; t')).toEqual([])
})

test('checksOf: a definition that cannot be read is read as before', () => {
  for (const line of ['t() { pytest', 't() ( pytest', 'function t { pytest', 't() pytest'])
    expect(checksOf(line), line).toEqual(line === 'function t { pytest' ? [] : ['pytest'])
})

// A line whose check ran, whose files changed and whose check ran again: its results come in order unless something is added.
const RERUN = "pytest | tail -1; sed -i '' s/a/b/ x; pytest | tail -1"

test('readingOf: a check in the background puts the results in no order, also with a run after a change', () => {
  const background = [
    '(pytest a) & wait',
    'pytest a | tail &',
    '{ pytest; echo; } &',
    'for d in a b; do pytest $d; done & wait',
    'for d in a b; do (cd $d && pytest) & done; wait',
    'while pytest; do sleep 1; done &',
    'if pytest; then echo; fi &',
    'case a in a) pytest;; esac &',
    '{ f() { echo; }; f; pytest a; echo; } &',
    '{ function f { echo; }; pytest a; } &',
    'pytest a && echo &',
    'pytest a &&\n echo &',
    'x=$(pytest a) &',
    't() { pytest a; }; t &',
    't() { pytest a & wait; }; t',
    't() { pytest a; }; if t; then echo; fi &',
  ]
  for (const line of background) expect(readingOf(`${RERUN}; ${line}`).order, JSON.stringify(line)).toBe('any')
})

test('readingOf: with no check in the background a run after a change leaves the order unclear', () => {
  const other = ['./a.sh &', '\n./a.sh &', '(./a.sh & ./b.sh & wait)', '{ ./a.sh; } &', 'for x in a; do ./a.sh; done &', 'if true; then ./a.sh & fi']
  for (const line of other) expect(readingOf(`${RERUN}; ${line}`).order, JSON.stringify(line)).toBe('unclear')
  expect(readingOf('pytest | tail -1; (./a.sh & wait)').order).toBe('any')
})

test('readingOf: a function called before and after a change was run again', () => {
  const t = "t() { (./run.sh a | grep ok) & wait; }; sed='x'; "
  const change = "sed -i '' s/a/b/ x"
  expect(readingOf(`${t}t; ${change}; go vet ./...; t`).order).toBe('unclear')
  // not around the change, another function, or a check from before that does not run again
  for (const line of [`t; t; ${change}; go vet ./...`, `u() { echo; }; t; ${change}; u`, `go test | tail; t; ${change}; t`])
    expect(readingOf(`${t}${line}`).order, line).toBe('any')
})

test('readingOf: a function that only prints does not tell that something was run again', () => {
  const change = "sed -i '' s/a/b/ x"
  const checks = 'pytest a | tail -3; pytest b | tail -3'
  for (const say of [
    'say() { echo "== $*"; }',
    'say() { printf "%s" "$1"; }',
    'say() { { echo a; echo b; } >&2; }',
    'say() { log "$@"; }; log() { echo "$@"; }',
  ]) {
    const line = `${say}; say fix; ${change}; ${checks}; say done; ./server.sh > log 2>&1 &`
    expect(readingOf(line).order, say).toBe('any')
    expect(verdictOf({ command: line, isError: false, hidden: 'tests', text: '1 failed in 0.1s\n3 passed in 0.1s' }), say).toBe('failed')
  }
  // one other program in the body is enough
  expect(readingOf(`say() { echo; ./run.sh; }; say; ${change}; go vet ./...; say; ./server.sh &`).order).toBe('unclear')
})

test('verdictOf: where the order is unclear, a failure before a last pass decides nothing', () => {
  const line = `${RERUN}; (./a.sh & wait)`
  const both = '1 failed in 0.1s\n4 passed in 0.1s'
  for (const hidden of [undefined, 'tests']) {
    expect(verdictOf({ command: line, isError: false, hidden, text: both }), `${hidden}`).toBeNull()
    expect(verdictOf({ command: line, isError: true, hidden, text: `Exit code 1\n${both}` }), `${hidden}`).toBeNull()
  }
  expect(piped(line, '4 passed in 0.1s\n1 failed in 0.1s')).toBe('failed')
  expect(piped(line, '4 passed in 0.1s')).toBe('passed')
  expect(verdictOf({ command: line, isError: false, hidden: 'tests', text: '4 passed in 0.1s' })).toBe('failed')
})

test('checksOf: functions that give more than 1,000 commands leave the line as it is written', () => {
  // read as written, `p pytest` is no check
  const line = (calls: number) => `p() { "$@"; }; p pytest; t() { a; }; ${'t; '.repeat(calls)}`
  expect(checksOf(line(999))).toEqual(['pytest'])
  expect(checksOf(line(1000))).toEqual([])
})

test('checksOf: functions nested more than 100 deep leave the line as it is written', () => {
  const chain = (depth: number) => `p() { "$@"; }; p pytest; ${Array.from({ length: depth }, (_, i) => `f${i}() { f${i + 1}; }; `).join('')}f0`
  expect(checksOf(chain(100))).toEqual(['pytest'])
  expect(checksOf(chain(101))).toEqual([])
})

test('checksOf: functions that take more than 100,000 steps leave the line as it is written', () => {
  // the body costs one step for its command, one for each word of it and one for the `;` after it
  const line = (words: number) => `p() { "$@"; }; p pytest ${'x '.repeat(words - 1)}`
  expect(checksOf(line(99_998))).toEqual(['pytest'])
  expect(checksOf(line(99_999))).toEqual([])
})

// Each function calls the next one twice, the last one runs `leaf`. Few enough that a missing limit fails the test and does not hang.
const doubling = (leaf: string) => `${Array.from({ length: 22 }, (_, i) => `f${i}() { f${i + 1}; f${i + 1}; }; `).join('')}f22() { ${leaf}; }; f0; pytest`

test('readingOf: functions made to cost time are read in time', () => {
  const lines = [
    doubling('echo'),
    doubling('g() { echo; }'),
    `t() { ${'t; '.repeat(3000)}}; ${'t; '.repeat(3000)}pytest`,
    `t() { ${'x() { :; }; '.repeat(2000)}}; ${'t; '.repeat(6000)}pytest`,
    `${'f() {\n'.repeat(11000)}pytest`,
    `${'f() (\n'.repeat(11000)}pytest`,
    `f()${'\n'.repeat(30000)}{ ${'a\n'.repeat(15000)}}; f`,
    `${Array.from({ length: 5000 }, (_, i) => `f${i}() { f${i + 1}; }; `).join('')}f0; pytest`,
    `t() { "$@"; }; ${'t '.repeat(30000)}pytest`,
    `t() { ${'"$@" '.repeat(10000)}; }; t ${'x '.repeat(10000)}`,
    `a() { b "$@" "$@"; }; b() { c "$@" "$@"; }; c() { d "$@" "$@"; }; d() { e "$@" "$@"; }; a ${'x '.repeat(15000)}`,
    `a() { b "$@"; b "$@"; }; b() { a2 "$@"; a2 "$@"; }; a2() { c "$@"; c "$@"; }; c() { "$@"; }; a ${'x '.repeat(30000)}`,
    `t() { ${'{ '.repeat(15000)}x; }; t`,
    `${'{ '.repeat(15000)}${'x& '.repeat(10000)}pytest`,
    `t() { :; }; ${'t & '.repeat(15000)}sed -i x y; pytest`,
    `o() { i() { ${'a; '.repeat(5000)}}; }; ${'o; '.repeat(3000)}pytest`,
  ]
  for (const line of lines) {
    const started = Date.now()
    readingOf(line)
    expect(Date.now() - started, line.slice(0, 30)).toBeLessThan(500)
  }
})
