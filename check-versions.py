# Compares the versions written in more than one place, so none of them drifts on its own: the Claude Code the mod is tested
# with (README, first entry of the CI matrix) and the version of the mod (latest release in CHANGELOG.md, plugin.json).
# Run: python3 check-versions.py
import json, os, re, sys

ROOT = os.path.dirname(os.path.abspath(__file__))
read = lambda path: open(os.path.join(ROOT, path), encoding='utf-8').read()
problems = []

def expect(what, found, wanted):
    if found is None or found != wanted:
        problems.append(f'{what}: {found!r}, expected {wanted!r}')

tested = re.search(r'Tested with (\d+(?:\.\d+)+)', read('README.md'))
matrix = re.search(r"claude-code: \['([\d.]+)'", read('.github/workflows/check.yml'))
expect('CI matrix first entry against the README', matrix and matrix[1], tested and tested[1])

# The CHANGELOG is the source: a release moves Unreleased under a version heading, and plugin.json follows it.
release = re.search(r'^## \[(\d+\.\d+\.\d+)\]', read('CHANGELOG.md'), re.M)
expect('plugin.json version against the latest CHANGELOG release', json.loads(read('.claude-plugin/plugin.json'))['version'], release and release[1])

if problems:
    print('\n'.join(problems))
    sys.exit(1)
print('check-versions.py: all versions agree')
