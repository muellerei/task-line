// The way a command line runs, as far as its words tell it: the body of a shell function runs where the function is called, and a
// single `&` puts a part of the line in the background.

// A command, or what stands between two commands. `call` is set on the `(` that opens the body of a called function.
export type Token = { words: string[]; op?: undefined; call?: undefined } | { op: string; call?: string; words?: undefined }

// Words that a shell reads before the command they start.
export const KEYWORDS = new Set(['if', 'then', 'elif', 'else', 'while', 'until', 'do', '!', '{', 'time'])
// What opens and closes a part of a line that a `&` after it puts in the background as a whole.
const OPENERS = new Set(['{', 'if', 'while', 'until', 'for', 'select', 'case'])
const CLOSERS = new Set(['}', 'done', 'fi', 'esac'])

export const isAssignment = (word: string) => /^[A-Za-z_]\w*=/.test(word)

// The places of the keywords at the start of a command, the `{` of `function t {` among them, and of the first word after them.
function headOf(words: string[]): number[] {
  const places: number[] = []
  for (let at = 0; at < words.length; at++) {
    if (words[at] === 'function' && words[at + 2] === '{') at += 2
    places.push(at)
    if (!KEYWORDS.has(words[at]!)) break
  }
  return places
}

// Where the `(` or `{` at word `word` of token `i` stands in the map of the closing ones.
const place = (i: number, word: number) => `${i}:${word}`

// Every `(` and `{` that is closed, with the token that closes it. One pass over the line: looking for the end of each body on its
// own would cost time with the square of the length, with many definitions that never end.
function closersOf(tokens: Token[]): Map<string, number> {
  const closers = new Map<string, number>()
  const parens: string[] = []
  const braces: string[] = []
  const close = (open: string[], i: number) => {
    const opener = open.pop()
    if (opener !== undefined) closers.set(opener, i)
  }
  tokens.forEach(({ op, words }, i) => {
    if (op === '(') parens.push(place(i, 0))
    else if (op === ')') close(parens, i)
    if (!words) return
    for (const at of headOf(words)) {
      if (words[at] === '{') braces.push(place(i, at))
      else if (words[at] === '}') close(braces, i)
    }
  })
  return closers
}

// A body runs from word `firstWord` of token `from` up to the token `to`, which closes it. The braces or parentheses around it are no
// part of it: a call stands in the place of the body as one group. `definedAt` is the place of the definition, its token and first word.
type Body = { definedAt: string; from: number; firstWord: number; to: number }
type Definition = { name: string; headerWord: number; body: Body }

// The function that is defined at token `i`, from word `start` on: `t() {`, `function t {`, `t() (`, with the body also on a later
// line. `headerWord` is the word after the keywords before it. Null where there is none, also when its body never ends.
function definitionAt(tokens: Token[], closers: Map<string, number>, i: number, start: number): Definition | null {
  const words = tokens[i]!.words!
  let headerWord = start
  while (KEYWORDS.has(words[headerWord] ?? '')) headerWord++
  const hasKeyword = words[headerWord] === 'function'
  const nameAt = hasKeyword ? headerWord + 1 : headerWord
  const name = words[nameAt]
  if (name === undefined || !/^[^$=]+$/.test(name)) return null
  // `opener` and `openerWord` name the `{` or `(` that opens the body, `from` and `firstWord` where the body starts after it
  const found = (opener: number, openerWord: number, from: number, firstWord: number) => {
    const to = closers.get(place(opener, openerWord))
    return to === undefined ? null : { name, headerWord, body: { definedAt: place(i, start), from, firstWord, to } }
  }
  if (hasKeyword && words[nameAt + 1] === '{') return found(i, nameAt + 1, i, nameAt + 2)
  if (words.length !== nameAt + 1) return null
  let j = i + 1
  if (tokens[j]?.op === '(' && tokens[j + 1]?.op === ')') j += 2
  else if (!hasKeyword) return null
  while (tokens[j]?.op === '\n') j++
  if (tokens[j]?.op === '(') return found(j, 0, j + 1, 0)
  return tokens[j]?.words?.[0] === '{' ? found(j, 0, j, 1) : null
}

// The longest line of 12,585 real calls had 168 commands. A line whose functions give more than this, as when every function calls
// the next one twice, is read as it is written.
const MAX_COMMANDS = 1000
// Bodies can cost time without giving a command, through `"$@"` above all, and the walk through them calls itself: both have a limit
// of their own.
const MAX_STEPS = 100_000
const MAX_DEPTH = 100

// A function that runs only these is a helper that prints, not something that was run as a test. The words that close a group are
// commands of their own.
const PRINTS = new Set(['echo', 'printf', ...CLOSERS])

// A definition in the walked line: whether it stays as it is written is known only when all calls have been seen.
type Written = { definedAt: string; token: number; headerStart: number; headerWord: number; to: number }

// The tokens of the line with the body of each function where it is called instead of where it is defined. A function with no call to
// be seen, as one that `trap`, `eval` or `"$(t)"` runs, stays where it is defined, as it is written.
function expand(tokens: Token[]): Token[] {
  const closers = closersOf(tokens)
  const bodies = new Map<string, Body>()
  // a function does not call itself again: inside `npm() { npm "$@"; }` the name is the program
  const running = new Set<string>()
  const out: (Token | Written)[] = []
  const called = new Set<string>()
  let commands = 0
  let steps = 0
  let others = 0
  // `args` are the words of the call whose body is walked, null outside of any: they stand where the body says `"$@"`.
  const walk = ({ from, firstWord, to }: Omit<Body, 'definedAt'>, args: string[] | null): boolean => {
    for (let i = from; i < to; i++) {
      const token = tokens[i]!
      const start = i === from ? firstWord : 0
      if (args) {
        // counted before the words are put together: nested bodies can multiply them
        let size = 0
        for (const word of token.words ?? []) size += word === '$@' ? args.length : 1
        steps += 1 + Math.max(token.words?.length ?? 0, size - start)
        if (steps > MAX_STEPS) return false
      }
      if (!token.words) {
        out.push(token)
        continue
      }
      const definition = definitionAt(tokens, closers, i, start)
      if (definition) {
        const { name, headerWord, body } = definition
        // the line breaks before the body are passed over here and have to count as well
        if (args) steps += body.from - i
        out.push({ definedAt: body.definedAt, token: i, headerStart: start, headerWord, to: body.to })
        bodies.set(name, body)
        i = body.to
        continue
      }
      let words = start > 0 ? token.words.slice(start) : token.words
      if (args && words.includes('$@')) words = words.flatMap(word => (word === '$@' ? args : [word]))
      let first = 0
      while (first < words.length && (KEYWORDS.has(words[first]!) || isAssignment(words[first]!))) first++
      const name = words[first]
      const body = name === undefined || running.has(name) ? undefined : bodies.get(name)
      if (name === undefined || !body) {
        if (words.length === 0) continue
        if (++commands > MAX_COMMANDS) return false
        if (name !== undefined && !PRINTS.has(name)) others++
        out.push({ words })
        continue
      }
      if (running.size >= MAX_DEPTH) return false
      if (first > 0) out.push({ words: words.slice(0, first) })
      called.add(body.definedAt)
      running.add(name)
      const open: Token = { op: '(', call: name }
      out.push(open)
      const before = others
      const isWhole = walk(body, words.slice(first + 1))
      // not a call that tells that something was run
      if (others === before) open.call = undefined
      out.push({ op: ')' })
      running.delete(name)
      if (!isWhole) return false
    }
    return true
  }
  if (!walk({ from: 0, firstWord: 0, to: tokens.length }, null)) return tokens
  // each stays as written once only, also where the function around it is called again
  const kept = new Set<string>()
  return out.flatMap(part => {
    if (!('definedAt' in part)) return [part]
    const { definedAt, token, headerStart, headerWord, to } = part
    const words = tokens[token]!.words!
    if (called.has(definedAt) || kept.has(definedAt)) return headerWord > headerStart ? [{ words: words.slice(headerStart, headerWord) }] : []
    kept.add(definedAt)
    return [{ words: words.slice(headerStart) }, ...tokens.slice(token + 1, to + 1)]
  })
}

// A command of a line, with its check or null.
export type Command = { words: string[]; check: string | null }
// Where the body of a called function starts among the commands.
export type Call = { name: string; command: number }

// The commands a line runs, in order; where each call of a function that does more than print starts among them; and whether a check
// runs in the background. A single `&` puts there all that belongs to the entry of the list before it: `a && b &`, `( … ) &`,
// `for … done &`. In doubt a check counts as being there.
export function runOf(tokens: Token[], checkOf: (words: string[]) => string | null) {
  const commands: Command[] = []
  const calls: Call[] = []
  // for the line and for each open group in it: where its current entry starts
  const levels = [{ entry: 0, isParen: false }]
  const top = () => levels.at(-1)!
  const leave = (isParen: boolean) => {
    if (levels.length > 1 && top().isParen === isParen) levels.pop()
  }
  let lastCheck = -1
  let isCheckInBackground = false
  // a line break after `|` or `&&` does not end the entry
  let isJoined = false
  for (const { words, op, call } of expand(tokens)) {
    if (words) {
      if (CLOSERS.has(words[0]!)) leave(false)
      for (const at of headOf(words)) {
        if (OPENERS.has(words[at]!)) levels.push({ entry: commands.length, isParen: false })
      }
      const check = checkOf(words)
      if (check !== null) lastCheck = commands.length
      commands.push({ words, check })
    } else if (op === '(') {
      levels.push({ entry: commands.length, isParen: true })
      if (call !== undefined) calls.push({ name: call, command: commands.length })
    } else if (op === ')') leave(true)
    else if (op === '&') {
      isCheckInBackground ||= lastCheck >= top().entry
      top().entry = commands.length
    } else if (op === ';' || (op === '\n' && !isJoined)) top().entry = commands.length
    if (op !== '\n') isJoined = op === '|' || op === '&&'
  }
  return { commands, calls, isCheckInBackground }
}
