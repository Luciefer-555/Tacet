"""Build the problem library's seed files from their authoring sources.

    python scripts/problem-library/build.py            # write problems/pilot/<slug>.json
    python scripts/problem-library/build.py --check    # fail if any file is stale
    python scripts/problem-library/build.py ml-relu    # one problem only

Sources live in problems/library-src/<slug>/. Every expected output in the
generated file is what the reference solution printed when this script ran it
(AGENTS rule 5): nothing is typed in by hand. The seeder's verifier runs the
same references again before anything can be applied.

A single problem's folder holds:
    problem.json   title, difficulty, layer, track, lazyBug, optional needsCustomImage/v2Variant and variant
    statement.md   the statement students read
    starter.py     starter code; must fail
    reference.py   the reference solution
    lazy.py        a plausible wrong solution the hidden cases must reject
    cases.py       cases() -> [{"input": obj-or-str, "hidden": bool, "tags": [...]}, ...]
and, for a port to another language, reference.<ext> and starter.<ext> with ext
js, ts, go or cs. A port is offered to students only when verified.json holds the
hash of exactly that reference, starter and these cases, written by
scripts/problem-library/verify-ports.mjs after running them in real E2B.

A single problem may also vary per student (lib/seededVariants.ts). Its
problem.json then has a "variant" block with the "slots" an owner would store
and a "defaults" value for each. The statement and the case inputs may use
{{slot}}; a string that starts with "#" becomes a bare JSON number, so
"#{{a}}450" is the number 4450 when a is 4. The published problem is the one
with the defaults filled in. The templates go into the library block, switched
off.

A staged problem's folder holds problem.json (with a "stages" list), overview.md
and header.py (imports shared by every stage), plus one folder per stage with
statement.md, starter.py, solution.py (only that stage's new functions),
main.py (that stage's input/output), lazy.py (a wrong version of that stage's
functions) and cases.py. Stage k's reference is header + solution.py of stages
1..k + main.py of stage k: the code a student has after k accepted stages.

Stdlib only, and no third-party imports, so it runs anywhere the seeder does.
"""

import hashlib
import importlib.util
import json
import os
import re
import subprocess
import sys
import time

# cases.py files are imported; do not leave __pycache__ folders in the sources.
sys.dont_write_bytecode = True

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
SRC = os.path.join(ROOT, "problems", "library-src")
OUT = os.path.join(ROOT, "problems", "pilot")

SOURCE_FETCHED_AT = "2026-12-19T00:00:00Z"
SOURCE_LICENCE = "CC BY 4.0, authored in-house for the TACET SVCE pilot"
SOURCE_URL = "https://syncin.vercel.app/problems/open/{slug}"
MAX_INPUT_BYTES = 32 * 1024
# Judge0 allows 2 s of CPU on Python 3.8, which is slower than a current CPython.
# A case that takes longer than this locally, start-up included, is too slow.
MAX_LOCAL_SECONDS = 0.6

PORT_EXTENSIONS = {"javascript": "js", "typescript": "ts", "go": "go", "csharp": "cs"}

UNVERIFIED = [
    "Not run on Judge0 or on a Python 3.8 interpreter: references ran on the local CPython in isolated mode, and Python 3.8 compatibility is a syntax and standard-library-name check only.",
    "Judge0 CPU time is estimated from local timings, not measured.",
]
# Layer 4 was written after E2B replaced Judge0 (D-56).
UNVERIFIED_E2B = [
    "Not run in a real E2B sandbox or on a Python 3.8 interpreter: references ran on the local CPython in isolated mode, and Python 3.8 compatibility is a syntax and standard-library-name check only.",
    "Sandbox run time is estimated from local timings, not measured.",
]


def read(path):
    with open(path, encoding="utf-8") as handle:
        return handle.read()


def load_cases(path):
    spec = importlib.util.spec_from_file_location("library_cases", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module.cases()


def run(code, stdin):
    started = time.perf_counter()
    result = subprocess.run(
        [sys.executable, "-I", "-c", code],
        input=stdin.encode("utf-8"),
        capture_output=True,
        timeout=20,
    )
    elapsed = time.perf_counter() - started
    stdout = result.stdout.decode("utf-8").replace("\r\n", "\n")
    return result.returncode, stdout, result.stderr.decode("utf-8", "replace"), elapsed


# The time limit applies when files are written. `--check` only compares output,
# so a slow or busy machine does not turn an up-to-date file into a failure.
ENFORCE_TIME_LIMIT = True


SLOT = re.compile(r"\{\{([a-z][a-z0-9_]*)\}\}")


def template_text(value):
    """A case input as text, with "#..." strings turned into bare numbers."""
    if isinstance(value, str):
        return value
    return re.sub(r'"#([0-9.{}a-z_]+)"', r"\1", json.dumps(value, separators=(",", ":")))


def fill(text, values):
    """The same substitution as applySlots in lib/seededVariants.ts; an unknown slot is an error."""
    return SLOT.sub(lambda match: str(values[match.group(1)]), text)


def build_cases(label, code, raw_cases, defaults=None, allow_empty=False, runner=None):
    """Run the reference on every input; return test cases plus tagged indexes."""
    cases, edge, large, slowest = [], [], [], 0.0
    for index, case in enumerate(raw_cases):
        stdin = fill(template_text(case["input"]), defaults or {})
        if len(stdin.encode("utf-8")) > MAX_INPUT_BYTES:
            raise SystemExit("%s case %d: input is over 32 KiB" % (label, index))
        status, stdout, stderr, elapsed = (runner or run)(code, stdin)
        if status != 0:
            raise SystemExit("%s case %d: reference exited %d: %s" % (label, index, status, stderr.strip().splitlines()[-1:]))
        if not allow_empty and not stdout.strip():
            raise SystemExit("%s case %d: reference printed nothing" % (label, index))
        if ENFORCE_TIME_LIMIT and elapsed > MAX_LOCAL_SECONDS:
            raise SystemExit("%s case %d: reference took %.2fs locally; too slow for Judge0" % (label, index, elapsed))
        slowest = max(slowest, elapsed)
        cases.append({"input": stdin, "expectedOutput": stdout.rstrip(), "hidden": bool(case["hidden"])})
        tags = case.get("tags", [])
        if "edge" in tags:
            edge.append(index)
        if "large" in tags:
            large.append(index)
    return cases, edge, large, slowest


EXAMPLE_MARKER = "@@EXAMPLE@@"


def with_example(label, statement, cases):
    """Replace the example marker with the first visible case, as the reference ran it."""
    if EXAMPLE_MARKER not in statement:
        raise SystemExit("%s: statement has no %s marker" % (label, EXAMPLE_MARKER))
    case = next(c for c in cases if not c["hidden"])
    shown_input = case["input"] if len(case["input"]) <= 400 else None
    if shown_input is None:
        raise SystemExit("%s: the first visible case is too long to show as the example" % label)
    example = "Example input:\n\n```\n%s\n```\n\nExample output:\n\n```\n%s\n```" % (shown_input, case["expectedOutput"])
    return statement.replace(EXAMPLE_MARKER, example)


def variant_block(meta, statement, raw_cases):
    """The per-student variant an owner of a ranked challenge could switch on."""
    inputs = [template_text(case["input"]) for case in raw_cases]
    first = next(text for text, case in zip(inputs, raw_cases) if not case["hidden"])
    # A template has no single answer to print; the student's first visible test case carries theirs.
    example = "Example input:\n\n```\n%s\n```\n\nThe expected output for these numbers is in the first visible test case." % first
    return {
        "enabled": False,
        "slots": meta["variant"]["slots"],
        "statement": statement.replace(EXAMPLE_MARKER, example),
        "inputs": inputs,
    }


def source_block(slug, meta, statement):
    return {
        "title": meta["title"],
        "statement": statement,
        "difficulty": meta["difficulty"],
        "problemFormat": "coding",
    }


def provenance(slug):
    return {
        "sourceCompany": "TACET",
        "sourceUrl": SOURCE_URL.format(slug=slug),
        "sourceLicence": SOURCE_LICENCE,
        "sourceFetchedAt": SOURCE_FETCHED_AT,
    }


def library_block(meta):
    block = {"layer": meta["layer"], "track": meta["track"], "order": meta["order"], "pureStdlib": True}
    if meta.get("note"):
        block["note"] = meta["note"]
    if meta.get("needsCustomImage"):
        block["needsCustomImage"] = meta["needsCustomImage"]
        block["v2Variant"] = meta["v2Variant"]
    return block


def port_hash(reference, starter, cases):
    """The digest verify-ports.mjs records (portHash)."""
    joined = "\u0002".join("%s\u0001%s" % (case["input"], case["expectedOutput"]) for case in cases)
    return hashlib.sha256("\u0000".join([reference, starter, joined]).encode("utf-8")).hexdigest()


def verified_ports(folder, cases):
    """Starter code for each port whose recorded run still matches its sources."""
    record_path = os.path.join(folder, "verified.json")
    record = json.loads(read(record_path)) if os.path.exists(record_path) else {}
    starters = {}
    for language, extension in PORT_EXTENSIONS.items():
        reference_path = os.path.join(folder, "reference." + extension)
        starter_path = os.path.join(folder, "starter." + extension)
        if language not in record or not (os.path.exists(reference_path) and os.path.exists(starter_path)):
            continue
        starter = read(starter_path)
        if record[language] == port_hash(read(reference_path), starter, cases):
            starters[language] = starter
    return starters


def build_single(slug, folder, meta):
    reference = read(os.path.join(folder, "reference.py"))
    raw_cases = load_cases(os.path.join(folder, "cases.py"))
    defaults = meta["variant"]["defaults"] if meta.get("variant") else {}
    cases, edge, large, slowest = build_cases(slug, reference, raw_cases, defaults)
    source_statement = read(os.path.join(folder, "statement.md")).strip() + "\n"
    statement = with_example(slug, fill(source_statement, defaults), cases)
    problem = source_block(slug, meta, statement)
    problem.update({
        "testCases": cases,
        "starterCode": {"python": read(os.path.join(folder, "starter.py")), **verified_ports(folder, cases)},
        "referenceSolution": reference,
        "referenceLanguage": "python",
    })
    problem.update(provenance(slug))
    library = library_block(meta)
    library.update({
        "lazySolution": read(os.path.join(folder, "lazy.py")),
        "lazyBug": meta["lazyBug"],
        "edgeCases": edge,
        "largeCases": large,
        "unverified": UNVERIFIED_E2B if meta["layer"] >= 4 else UNVERIFIED,
    })
    if meta.get("variant"):
        library["seededVariants"] = variant_block(meta, source_statement, raw_cases)
    problem["library"] = library
    return problem, slowest


def build_staged(slug, folder, meta):
    header = read(os.path.join(folder, "header.py"))
    solutions, stages, library_stages, slowest = [], [], [], 0.0
    for number, stage_meta in enumerate(meta["stages"], start=1):
        stage_dir = os.path.join(folder, stage_meta["dir"])
        solution = read(os.path.join(stage_dir, "solution.py"))
        main = read(os.path.join(stage_dir, "main.py"))
        reference = "\n\n".join([header.rstrip()] + [s.rstrip() for s in solutions + [solution]] + [main.rstrip()]) + "\n"
        lazy = "\n\n".join([header.rstrip()] + [s.rstrip() for s in solutions] + [read(os.path.join(stage_dir, "lazy.py")).rstrip(), main.rstrip()]) + "\n"
        label = "%s stage %d" % (slug, number)
        cases, edge, large, stage_slowest = build_cases(label, reference, load_cases(os.path.join(stage_dir, "cases.py")))
        slowest = max(slowest, stage_slowest)
        stage = {
            "title": stage_meta["title"],
            "description": with_example(label, read(os.path.join(stage_dir, "statement.md")).strip() + "\n", cases),
            "starterCode": {"python": read(os.path.join(stage_dir, "starter.py"))},
            "testCases": cases,
            "referenceSolution": reference,
            "referenceLanguage": "python",
            "unlockThreshold": 1,
            "independent": False,
        }
        if stage_meta.get("hints"):
            stage["hints"] = {"enabled": True, "tiers": [{"tier": i + 1, "text": text} for i, text in enumerate(stage_meta["hints"])]}
        stages.append(stage)
        library_stages.append({
            "lazySolution": lazy,
            "lazyBug": stage_meta["lazyBug"],
            "edgeCases": edge,
            "largeCases": large,
        })
        solutions.append(solution)

    first = stages[0]
    problem = source_block(slug, meta, read(os.path.join(folder, "overview.md")).strip() + "\n")
    problem.update({
        "testCases": first["testCases"],
        "starterCode": first["starterCode"],
        "referenceSolution": first["referenceSolution"],
        "referenceLanguage": "python",
        "stages": stages,
    })
    problem.update(provenance(slug))
    library = library_block(meta)
    library.update({"stages": library_stages, "unverified": UNVERIFIED})
    problem["library"] = library
    return problem, slowest


def build(slug):
    folder = os.path.join(SRC, slug)
    meta = json.loads(read(os.path.join(folder, "problem.json")))
    return build_staged(slug, folder, meta) if meta.get("stages") else build_single(slug, folder, meta)


def serialise(problem):
    return json.dumps(problem, indent=2, ensure_ascii=False) + "\n"


def main(argv):
    global ENFORCE_TIME_LIMIT
    check = "--check" in argv
    ENFORCE_TIME_LIMIT = not check
    wanted = [arg for arg in argv if not arg.startswith("--")]
    slugs = wanted or sorted(name for name in os.listdir(SRC) if os.path.isfile(os.path.join(SRC, name, "problem.json")))
    stale = []
    for slug in slugs:
        problem, slowest = build(slug)
        text = serialise(problem)
        target = os.path.join(OUT, slug + ".json")
        current = read(target) if os.path.exists(target) else None
        if check:
            if current != text:
                stale.append(slug)
            continue
        if current != text:
            with open(target, "w", encoding="utf-8", newline="\n") as handle:
                handle.write(text)
        print("%-28s slowest local case %.3fs" % (slug, slowest))
    if check:
        if stale:
            print("stale: " + ", ".join(stale))
            return 1
        print("all %d library files are up to date" % len(slugs))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
