# How a command is read

The [README](../README.md#failing-checks) lists which programs count as a check and what turns the line red. This page holds the rules behind it: how task-line reads the command line that Claude ran.

## One shell line, read like a shell

A check has to be the command that starts. The line reads a command as a shell does: quotes group a word, `;`, `&&`, `||`, `|` and a line break end a command, a backslash before a line break joins two lines, and a here document is skipped. The rest of the line that opens a here document is read, so `cat <<EOF > f && npm test` runs the test.

## Two things the line does not understand

- A `#` comment: `echo hi # && pytest` still counts as a pytest run.
- A `<<` inside quotes: `echo "<<A"` is read as the start of a here document.

Both only change what the line shows. The output of the command is in front of you anyway.

## Options before the subcommand

Options between the program and its subcommand are skipped: `npm --prefix app test`, `pnpm -r test`, `pnpm --filter web build`, `yarn workspace web test` and `cargo +nightly test` count. A word that an option takes as its value is no subcommand or target (`make -C build install` is no check). Only the options the line knows take a value; an unknown option followed by a word is read as a flag.

## What comes before the program

`FOO=1`, `sudo`, `time`, `env`, `timeout` (and `gtimeout`) with its options and duration, `uv run`, `poetry run`, `bundle exec` and `pnpm exec` are skipped. So `cd app && npm test` and `FOO=1 uv run pytest -x` count.

`npm`, `pnpm`, `yarn`, `bun`, `npx`, `bunx` and `go tool` can start a tool by its name, also after `exec`, `x` or `dlx` and options (`pnpm -s exec vitest`, `npx --no-install eslint`). The check then has the name of the tool, so a red of `npx vitest` is taken away by `vitest`.

A redirection and what it names are no words of the command: `make 2>&1` and `make > log` are a `make` without a target.

## The name has to end there

`npm run test:unit` counts, while `cat pytest.ini`, `ls tsc/`, `make-dist`, `echo "run cargo test"` and `grep -r pytest .` never do.

## Interrupt, timeout, background

A command that you interrupted, that ran into its timeout, that was started in the background, that a hook blocked or that you refused does not count, and neither turns the line red nor clears it. What the tool reports (measured):

- an interrupt: `Exit code 137` and a line that says so
- a timeout: `Exit code 143` and a line that says so
- a background start: an answer at once, before the command has run

The programs `timeout` and `gtimeout` count the same way. A check behind one of them that ends with exit code 124 or 137, where the exit code answers, neither turns the line red nor clears it, unless Claude Code reports a failure or a result line that is read says failed.

## When the exit code is 0 and a check failed

The exit code of a line is that of its last command, so `pytest | tail -5` exits with the code of `tail`. Where the check is the only check of the line and also its last command, and no single `&` runs commands side by side, the exit code answers and the output is not read. A failure that Claude Code reports counts there too. Everywhere else:

- **Claude Code's report.** From 2.1.334 on (measured) a `Bash` result can carry `hiddenRunFailure` with `tests` or `other` when the host finds a failure in the printed text. Both make the run failed. Any other value is ignored. The field is marked as internal in the host's types, so it may change.
- **The output.** The last line that tells a result counts, colour codes aside. With commands side by side any failure counts, since the results come in no order.
- **A change in between.** When a command after a check changes files (`cp`, `mv`, `patch`, `sed -i`, a script run by `python`, `node`, `perl` or `ruby`, `git checkout`, `restore`, `reset`, `stash`, `apply`, `revert` or `switch`) and every check that ran before it runs again after it, the runs are about different code. The last result in the output then counts, also against the report of the host.
- **A missing program.** Behind a pipe, a run that never started prints nothing but the message of the shell, such as `command not found: timeout` (zsh, bash, sh and dash forms) or Python's `No module named pytest` for `-m pytest`. It is a result line that says failed, if the name is a word of a check's command: the program or what stands before it. A missing program of another command changes nothing.
- **Otherwise** the host's report counts as a failure; without one the last result, and without a result line the exit code. Behind `timeout`, an exit code of 0 without a result line decides nothing, since a run that was cut off prints none; so `timeout 60 tsc | head` takes no red away.
- **A line that ends in an error** while the output says passed: with one check nothing is decided, since something else may have failed or the check in a way the output does not tell. There is no new red, and a red that is there stays. With several checks the error stands, since it may come from one of them.

Lines the mod reads as a result:

| Tool                            | Failed                                                                                                                 | Passed                                                       |
| ------------------------------- | ---------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| pytest, vitest, jest, deno      | `1 failed`, `1 error in`, `FAILED tests/a.py::b`                                                                       | `4 passed`                                                   |
| mocha, bun test                 | `1 failing`, `2 fail`, `(fail)`                                                                                        | `1 passing`, `0 fail`                                        |
| node --test                     | `ℹ fail 1`, `✖ failing tests:`                                                                                         | `ℹ fail 0`                                                   |
| unittest                        | `FAILED (errors=1)`, `NO TESTS RAN`                                                                                    | `OK`                                                         |
| go                              | `FAIL`, `--- FAIL:`, `a.go:1:2: ...`, `vet: ...`                                                                       | `ok`                                                         |
| cargo                           | `test result: FAILED`, `error[E0425]:`, `error: could not compile`                                                     | `test result: ok`, `Finished`                                |
| tsc                             | `error TS2322:`                                                                                                        | none                                                         |
| ruff, mypy, pyright, eslint     | `Found 1 error`, `1 error, 0 warnings`, `✖ 1 problem (1 error`                                                         | `All checks passed`, `Success: no issues found`, `0 errors,` |
| prettier, biome                 | `[warn] Code style issues`, `× Some errors were emitted`                                                               | `All matched files use Prettier`, `No fixes applied`         |
| playwright, rspec               | `1 failed`, `Error: No tests found`, `2 examples, 1 failure`                                                           | `1 passed`, `0 failures`                                     |
| swift                           | `with 1 failure`, `✘ Test run with`, `error:` after a `.swift` position                                                | `with 0 failures`, `✔ Test run with`, `Build complete!`      |
| claude plugin test and validate | `claude plugin test: ...: no hooks module`, `✘ Validation failed`                                                      | `✔ Validation passed`                                        |
| make, npm, pnpm, yarn, bun      | `make: ***`, `npm error`, `ELIFECYCLE`, `error Command failed`, `error: script ... exited`, `error: Could not resolve` | `Done in 0.5s.`                                              |

A test file that did not load (`Test Files  1 failed`) or a coverage below its limit, printed right above the passed tests, counts as failed. Playwright prints its failed tests first, so its `1 passed` after a `1 failed` does not take the failure away.

A run can fail with every test passed, and counts as failed: a missed coverage (`ERROR: Coverage for ...` in vitest, `Jest: Coverage for ...`, which jest prints above its passed tests, and `ℹ Error: ... coverage does not meet threshold` in node) and an error outside any test (`Errors  1 error` in vitest). Measured with vitest 5.1.2, jest 30.5.2 and node 24.15.0.

### What this does not see

- An output that no longer shows the failure: `| head -3`, `| grep -c .`, `> /dev/null`, or a `tail` that cuts off a summary.
- A very long output reaches the mod only with its first 2 KB (measured with 2.1.358). It is not read, and only the host's report counts.
- A tool whose result lines the mod does not know (`gradle`, `mvn`, `dotnet` and `phpunit` were not measured): only the host's report counts.
- A test that fails and another that passes after it, in one line: the last result says passed, unless the host reports the failure.
- A printed log with a result line in it, in the same line as a check, can turn the line red.
- A change in between is told by the command, not by what it did: a `node` script that changes nothing counts as a change.
