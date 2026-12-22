"""Add the hardening cases and lazy fixtures to the original pilot problems.

    python scripts/pilot-original/build.py            # rewrite problems/pilot/<slug>.json
    python scripts/pilot-original/build.py --check    # fail if any file is stale

These problems are written by hand, unlike the library's. Their statements,
starters, references and first test cases are read from the seed file and kept
as they are. This script appends the hidden cases in cases.py, whose expected
outputs are what the reference printed (AGENTS rule 5), and a `library` block
the seeder strips. Stdlib only.
"""

import importlib.util
import json
import os
import sys

sys.dont_write_bytecode = True

HERE = os.path.dirname(os.path.abspath(__file__))


def load(name, path):
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


library = load("library_build", os.path.join(HERE, "..", "problem-library", "build.py"))
CASES = load("original_cases", os.path.join(HERE, "cases.py"))


def build(slug, spec):
    problem = json.loads(library.read(os.path.join(library.OUT, slug + ".json")))
    block = problem.pop("library", None)
    originals = problem["testCases"][: block["originalCases"]] if block else problem["testCases"]
    added, edge, large, slowest = library.build_cases(
        slug, problem["referenceSolution"], spec["cases"](), allow_empty=True)
    seen = {case["input"] for case in originals}
    for case in added:
        if case["input"] in seen or not case["hidden"]:
            raise SystemExit("%s: a new case is visible or repeats an input: %r" % (slug, case["input"][:80]))
        seen.add(case["input"])
    problem["testCases"] = originals + added
    problem["library"] = {
        "layer": 0,
        "track": spec["track"],
        "pureStdlib": True,
        "originalCases": len(originals),
        "lazySolution": library.read(os.path.join(HERE, "lazy", slug + ".py")),
        "lazyBug": spec["lazyBug"],
        "edgeCases": [len(originals) + index for index in edge],
        "largeCases": [len(originals) + index for index in large],
        "unverified": library.UNVERIFIED_E2B,
    }
    return problem, slowest


def main(argv):
    check = "--check" in argv
    library.ENFORCE_TIME_LIMIT = not check
    stale = []
    for slug, spec in CASES.PROBLEMS.items():
        problem, slowest = build(slug, spec)
        text = library.serialise(problem)
        target = os.path.join(library.OUT, slug + ".json")
        current = library.read(target)
        if check:
            if current != text:
                stale.append(slug)
            continue
        if current != text:
            with open(target, "w", encoding="utf-8", newline="\n") as handle:
                handle.write(text)
        print("%-32s %2d cases, slowest local %.3fs" % (slug, len(problem["testCases"]), slowest))
    if check:
        if stale:
            print("stale: " + ", ".join(stale))
            return 1
        print("all %d original files are up to date" % len(CASES.PROBLEMS))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
