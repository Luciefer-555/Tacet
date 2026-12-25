/**
 * Watches a student's Python program run, and reports what it really did.
 *
 * This is where the quiz's answer keys come from. The probe is a Python program
 * that runs in the same sandbox as grading. It parses the student's code with
 * Python's own `ast` module, so strings, docstrings, comments and `//` can never
 * be mistaken for code, adds counters to the parsed tree, runs it, and prints
 * what it saw: how often each loop body ran, what each function returned, what
 * each variable held.
 *
 * Python shuffles the order of a set of words on every start, and two runs can
 * agree by luck. So one run takes such sets in sorted order and the other in
 * reverse: whatever follows that order then always differs and is dropped. A
 * set's order can also show in ways that cannot be turned round (`pop`, or
 * printing the set); a run that does that is not used at all.
 *
 * What it reports is trusted only after `lib/quiz/facts.ts` has checked it
 * against a plain run of the unchanged code and against a second probe run.
 *
 * Wrong values are made here too, by small fixed changes to the real value,
 * because only Python can say whether two Python values are equal.
 */

import type { RunResult } from '@/lib/runner/index';

export interface ShownValue {
  text: string;
  /** Plain word for the kind of value: number, text, list, dictionary, ... */
  type: string;
}

export interface ObservedValue extends ShownValue {
  /** Values that are different from the real one, checked in Python. */
  wrong: ShownValue[];
}

export interface ObservedFunction {
  name: string;
  line: number;
  params: string[];
  /** How many times its body ran. */
  calls: number;
  /** Who called it: 'top level', 'itself', another function's name or 'other'. */
  callers: string[];
  callsItself: boolean;
  /** Its code contains a call to itself, whether or not this run reached it. */
  mentionsItself: boolean;
  /** The first call, as `f(1, 'a')`, when every argument can be shown. */
  firstCall: string | null;
  returned: ObservedValue | null;
}

export interface ObservedLoop {
  line: number;
  kind: 'for' | 'while';
  /** Function it is in, or null at the top level. */
  scope: string | null;
  names: string[];
  count: number;
}

export interface ObservedBranch {
  line: number;
  scope: string | null;
  names: string[];
  checked: number;
  taken: number;
}

export interface ObservedVariable {
  name: string;
  scope: string | null;
  line: number;
  /** What it held when the function's first call, or the program, finished. */
  final: ObservedValue | null;
  /** The kind of value it held then, even when the value itself is too long to show. */
  holds: string | null;
  /** Given once, as a value written in full in the code, so anyone can read it there. */
  writtenOut: boolean;
  /** The first numbers it was given, in order. */
  values: string[];
  direction: 'increases' | 'decreases' | 'stays the same' | 'goes up and down' | null;
  assigned: number;
}

export interface ObservedParameter {
  name: string;
  scope: string;
  holds: string | null;
}

export interface ProbeFacts {
  ok: true;
  stdout: string;
  functions: ObservedFunction[];
  loops: ObservedLoop[];
  branches: ObservedBranch[];
  variables: ObservedVariable[];
  /** What the first call to each function was given. */
  parameters: ObservedParameter[];
  sorts: boolean;
  nestedLoops: boolean;
}

export type ProbeResult = ProbeFacts | { ok: false; reason: string };

const PROBE = String.raw`
import ast, builtins, collections, io, json, sys, threading, types

FILE = "<solution>"
P = json.loads(__PAYLOAD__)
TOP = "top level"

def emit(result):
    sys.__stdout__.write("\n" + P["nonce"] + json.dumps(result) + "\n")
    sys.__stdout__.flush()

# ---- values that repr shows exactly

NAMES = {bool: "true or false", int: "number", float: "number", str: "text", list: "list", tuple: "tuple", dict: "dictionary", set: "set"}
SIZED = (str, list, tuple, dict, set)

def plain(value):
    if type(value) in (collections.defaultdict, collections.Counter, collections.OrderedDict):
        return dict(value)
    if type(value) is collections.deque:
        return list(value)
    return value

def show(value):
    if type(value) is set and value:
        return "{" + ", ".join(sorted(map(repr, value))) + "}"
    return repr(value)

def literal(value, limit=120):
    value = plain(value)
    if type(value) not in NAMES or (isinstance(value, SIZED) and len(value) > 40):
        return None
    try:
        text = show(value)
        if len(text) > limit:
            return None
        if value != set():
            back = ast.literal_eval(text)
            if type(back) is not type(value) or back != value:
                return None
    except Exception:
        return None
    return text

def kind_of(value):
    return NAMES.get(type(plain(value)))

def snapshot(value):
    """A copy that later code cannot change, or None when repr cannot show it."""
    text = literal(value)
    if text is None:
        return None
    return (set() if text == "set()" else ast.literal_eval(text),)

def other_kinds(value):
    kind = type(value)
    if kind in SIZED[1:] and value:
        for other in (list, dict, set):
            if other is not kind:
                yield dict.fromkeys(value, 1) if other is dict else sorted(value, key=repr) if kind is set else other(value)

def small_changes(value):
    kind = type(value)
    if kind is bool:
        yield not value
        yield None
    elif kind is int:
        yield value + 1
        yield value - 1
        yield value * 2
        yield value + 2
    elif kind is float:
        yield value + 1
        yield value / 2
        yield value * 2
        yield -value
    elif kind is str and value:
        yield value[::-1]
        yield value[:-1]
        yield value + value[-1]
        yield value.swapcase()
    elif kind in (list, tuple) and value:
        yield value[:-1]
        yield value[::-1]
        for change in small_changes(value[-1]):
            yield value[:-1] + kind([change])
        yield value + value[-1:]
    elif kind is dict and value:
        items = list(value.items())
        yield dict(items[:-1])
        for change in small_changes(items[0][1]):
            yield dict([(items[0][0], change)] + items[1:])
    elif kind is set and value:
        items = sorted(value, key=repr)
        yield set(items[:-1])
        for change in small_changes(items[0]):
            yield set(items[1:] + [change])

def observed(value):
    """The value and up to four wrong ones, each checked to be different from it."""
    value = plain(value)
    text = literal(value)
    if text is None:
        return None
    wrong, seen = [], {text}
    def add(source, most):
        added = 0
        try:
            for other in source(value):
                shown = "None" if other is None else literal(other)
                if shown is None or shown in seen or (type(other) is type(value) and other == value):
                    continue
                seen.add(shown)
                wrong.append({"text": shown, "type": NAMES.get(type(other), "nothing")})
                added += 1
                if added == most:
                    return
        except TypeError:
            pass
    add(other_kinds, 2)
    add(small_changes, 3)
    return {"text": text, "type": NAMES[type(value)], "wrong": wrong}

# ---- the order of a set, which Python does not fix

STATE = {"sorts": False, "unordered": False}
TAKES_ITEMS = {"list", "tuple", "enumerate", "zip", "map", "filter", "iter", "next", "reversed", "sorted", "sum", "min", "max", "dict", "deque", "Counter", "OrderedDict", "chain", "reduce", "accumulate", "islice", "join", "extend", "extendleft", "fromkeys", "fsum", "heapify", "from_iterable"}
SHOWS_ITEMS = {"str", "repr", "print", "format", "ascii", "write", "dumps", "pformat", "pprint"}

def shuffled(value):
    return type(value) in (set, frozenset) and len(value) > 1 and not all(type(item) in (int, bool, float) for item in value)

def in_order(value):
    return sorted(value, key=repr, reverse=P["reverse"]) if shuffled(value) else value

def shown(value):
    if shuffled(value):
        STATE["unordered"] = True
    return value

def wrap(function, node):
    if isinstance(node, ast.Starred):
        return node
    return ast.copy_location(ast.Call(ast.Name(function, ast.Load()), [node], []), node)

class Order(ast.NodeTransformer):
    def items(self, node):
        self.generic_visit(node)
        node.iter = wrap("__quiz_order__", node.iter)
        return node

    visit_For = visit_comprehension = items

    def visit_Starred(self, node):
        self.generic_visit(node)
        if isinstance(node.ctx, ast.Load):
            node.value = wrap("__quiz_order__", node.value)
        return node

    def visit_Assign(self, node):
        self.generic_visit(node)
        if any(isinstance(target, (ast.Tuple, ast.List)) for target in node.targets):
            node.value = wrap("__quiz_order__", node.value)
        return node

    def visit_YieldFrom(self, node):
        self.generic_visit(node)
        node.value = wrap("__quiz_order__", node.value)
        return node

    def visit_FormattedValue(self, node):
        self.generic_visit(node)
        node.value = wrap("__quiz_shown__", node.value)
        return node

    def visit_Call(self, node):
        self.generic_visit(node)
        name = node.func.id if isinstance(node.func, ast.Name) else node.func.attr if isinstance(node.func, ast.Attribute) else None
        function = "__quiz_order__" if name in TAKES_ITEMS else "__quiz_shown__" if name in SHOWS_ITEMS else None
        if function:
            node.args = [wrap(function, arg) for arg in node.args]
        return node

# ---- adding counters to the parsed program

COUNTS = []
FUNCTIONS, LOOPS, BRANCHES, VARIABLES = [], [], [], {}

def counter():
    COUNTS.append(0)
    return len(COUNTS) - 1

def hook(index, name=None):
    args = [ast.Constant(index)] + ([ast.Name(name, ast.Load())] if name else [])
    return ast.Expr(ast.Call(ast.Name("__quiz_probe__", ast.Load()), args, []))

def names_in(*nodes):
    return sorted({n.id for node in nodes if node is not None for n in ast.walk(node) if isinstance(n, ast.Name)})

def own_nodes(function):
    todo = list(function.body)
    while todo:
        node = todo.pop()
        yield node
        if not isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef, ast.Lambda)):
            todo.extend(ast.iter_child_nodes(node))

class Instrument(ast.NodeTransformer):
    def __init__(self):
        self.scope = [("module", None, set())]
        self.loop_depth = 0
        self.nested = False

    def where(self):
        for kind, name, _ in reversed(self.scope):
            if kind == "function":
                return name
        return None

    def key(self, name):
        kind, scope, _ = self.scope[-1]
        return (scope if kind == "function" else None, name)

    def variable(self, name, line):
        kind, _, shared = self.scope[-1]
        if kind == "class" or name in shared or name.startswith("__"):
            return None
        key = self.key(name)
        if key not in VARIABLES:
            VARIABLES[key] = {"index": counter(), "line": line, "values": [], "up": False, "down": False, "numbers": True, "last": None, "assigned": 0, "final": None, "holds": None, "scope": key[0], "written": False}
        return hook(VARIABLES[key]["index"], name)

    def assigned(self, target):
        if isinstance(target, ast.Name):
            yield target.id
        elif isinstance(target, (ast.Tuple, ast.List)):
            for part in target.elts:
                yield from self.assigned(part)

    def after(self, node):
        targets = node.targets if isinstance(node, ast.Assign) else [node.target] if isinstance(node, ast.AugAssign) or (isinstance(node, ast.AnnAssign) and node.value) else []
        hooks = [self.variable(name, node.lineno) for target in targets for name in self.assigned(target)]
        if isinstance(node, (ast.Assign, ast.AnnAssign)) and hooks and hooks[0]:
            try:
                ast.literal_eval(node.value)
                VARIABLES[self.key(targets[0].id)]["written"] = True
            except (ValueError, TypeError, AttributeError, KeyError, SyntaxError, MemoryError, RecursionError):
                pass
        return [h for h in hooks if h]

    def generic_visit(self, node):
        for field, old in ast.iter_fields(node):
            if isinstance(old, list) and old and isinstance(old[0], ast.stmt):
                fresh = []
                for statement in old:
                    if isinstance(statement, ast.If):
                        fresh.append(self.branch(statement))
                    fresh.append(self.visit(statement))
                    fresh.extend(self.after(statement))
                setattr(node, field, fresh)
            elif isinstance(old, list):
                for item in old:
                    if isinstance(item, ast.AST):
                        self.visit(item)
            elif isinstance(old, ast.AST):
                self.visit(old)
        return node

    def branch(self, node):
        checked, taken = counter(), counter()
        BRANCHES.append({"line": node.lineno, "scope": self.where(), "names": names_in(node.test), "checked": checked, "taken": taken})
        node._quiz_taken = taken
        return hook(checked)

    def visit_If(self, node):
        self.generic_visit(node)
        node.body.insert(0, hook(node._quiz_taken))
        return node

    def loop(self, node, kind, *header):
        index = counter()
        LOOPS.append({"line": node.lineno, "kind": kind, "scope": self.where(), "names": names_in(*header), "count": index})
        self.loop_depth += 1
        self.nested = self.nested or self.loop_depth > 1
        start = [hook(index)]
        if kind == "for":
            start += [h for h in (self.variable(name, node.lineno) for name in self.assigned(node.target)) if h]
        self.generic_visit(node)
        self.loop_depth -= 1
        node.body[0:0] = start
        return node

    def visit_For(self, node):
        return self.loop(node, "for", node.target, node.iter)

    def visit_While(self, node):
        return self.loop(node, "while", node.test)

    def visit_ClassDef(self, node):
        self.scope.append(("class", node.name, set()))
        self.generic_visit(node)
        self.scope.pop()
        return node

    def function(self, node, plain_function):
        own = list(own_nodes(node))
        shared = {name for n in own if isinstance(n, (ast.Global, ast.Nonlocal)) for name in n.names}
        simple = plain_function and not any(isinstance(n, (ast.Yield, ast.YieldFrom)) for n in own)
        method = self.scope[-1][0] == "class"
        a = node.args
        params = [p.arg for p in a.posonlyargs + a.args + a.kwonlyargs]
        def is_self_call(n):
            if not isinstance(n, ast.Call):
                return False
            if method:
                return isinstance(n.func, ast.Attribute) and n.func.attr == node.name
            return isinstance(n.func, ast.Name) and n.func.id == node.name
        FUNCTIONS.append({
            "name": node.name, "line": node.lineno, "first": min([node.lineno] + [d.lineno for d in node.decorator_list]),
            "params": [p for p in params if not (method and p in ("self", "cls"))], "varied": bool(a.vararg or a.kwarg), "simple": simple,
            "mentionsItself": any(is_self_call(n) for n in ast.walk(node)),
            "calls": 0, "callers": set(), "frame": None, "args": None, "holds": {}, "returned": None,
        })
        depth, self.loop_depth = self.loop_depth, 0
        self.scope.append(("function", node.name, shared))
        self.generic_visit(node)
        self.scope.pop()
        self.loop_depth = depth
        return node

    def visit_FunctionDef(self, node):
        return self.function(node, True)

    def visit_AsyncFunctionDef(self, node):
        return self.function(node, False)

# ---- watching the run

BY_INDEX = {}
BY_CODE = {}
BY_NAME = {}

def probe(index, *value):
    COUNTS[index] += 1
    if not value:
        return
    entry, value = BY_INDEX[index], value[0]
    # Only the function's first call counts, so a recursive call cannot mix its values in.
    if entry["scope"] is not None and BY_NAME.get(entry["scope"], {}).get("frame") is not sys._getframe(1):
        return
    entry["assigned"] += 1
    if type(value) not in (int, float):
        entry["numbers"] = False
        return
    last = entry["last"]
    if last is not None:
        entry["up"] = entry["up"] or value > last
        entry["down"] = entry["down"] or value < last
    entry["last"] = value
    if len(entry["values"]) < 4:
        entry["values"].append(repr(value))

def caller_of(frame, own):
    back = frame.f_back
    while back is not None and back.f_code.co_filename == FILE and back.f_code.co_name in ("<listcomp>", "<setcomp>", "<dictcomp>", "<genexpr>"):
        back = back.f_back
    if back is None or back.f_code.co_filename != FILE:
        return "other"
    if back.f_code.co_name == "<module>":
        return TOP
    found = BY_CODE.get((back.f_code.co_name, back.f_code.co_firstlineno))
    return "other" if found is None else "itself" if found is own else found["name"]

def watch(frame, event, arg):
    if event == "c_call":
        if frame.f_code.co_filename == FILE and (arg is sorted or (getattr(arg, "__name__", "") == "sort" and type(getattr(arg, "__self__", None)) is list)):
            STATE["sorts"] = True
        if frame.f_code.co_filename == FILE and getattr(arg, "__name__", "") == "pop" and shuffled(getattr(arg, "__self__", None)):
            STATE["unordered"] = True
        return
    if frame.f_code.co_filename != FILE:
        return
    entry = BY_CODE.get((frame.f_code.co_name, frame.f_code.co_firstlineno))
    if entry is None:
        return
    if event == "call":
        entry["calls"] += 1
        entry["callers"].add(caller_of(frame, entry))
        if entry["calls"] == 1:
            entry["frame"] = frame
            entry["args"] = [literal(frame.f_locals.get(p), 40) for p in entry["params"]]
            entry["holds"] = {p: kind_of(frame.f_locals.get(p)) for p in entry["params"]}
    elif event == "return" and entry["frame"] is frame:
        entry["frame"] = None
        entry["returned"] = snapshot(arg)
        for (scope, name), variable in VARIABLES.items():
            if scope == entry["name"] and name in frame.f_locals:
                variable["final"] = snapshot(frame.f_locals[name])
                variable["holds"] = kind_of(frame.f_locals[name])

def main():
    try:
        tree = ast.parse(P["source"], FILE)
    except (SyntaxError, ValueError, RecursionError):
        return emit({"ok": False, "reason": "not parsed"})
    instrument = Instrument()
    tree = ast.fix_missing_locations(Order().visit(instrument.visit(tree)))
    for variable in VARIABLES.values():
        BY_INDEX[variable["index"]] = variable
    names = [f["name"] for f in FUNCTIONS]
    unique = [f for f in FUNCTIONS if names.count(f["name"]) == 1]
    for entry in unique:
        BY_CODE[(entry["name"], entry["first"])] = BY_NAME[entry["name"]] = entry
    builtins.__quiz_probe__ = probe
    builtins.__quiz_order__ = in_order
    builtins.__quiz_shown__ = shown

    module = types.ModuleType("__main__")
    module.__file__ = "main.py"
    sys.modules["__main__"] = module
    raw = io.BytesIO()
    sys.stdout = io.TextIOWrapper(raw, encoding="utf-8", newline="\n", write_through=True)
    captured, failure = sys.stdout, None
    code = compile(tree, FILE, "exec")
    threading.setprofile(watch)
    sys.setprofile(watch)
    try:
        exec(code, module.__dict__)
    except SystemExit as stop:
        failure = None if stop.code in (None, 0) else "stopped with an error"
    except BaseException:
        failure = "stopped with an error"
    finally:
        sys.setprofile(None)
        threading.setprofile(None)
    if failure:
        return emit({"ok": False, "reason": failure})
    if STATE["unordered"]:
        return emit({"ok": False, "reason": "uses the order of a set, which Python does not fix"})
    captured.flush()
    stdout = raw.getvalue().decode("utf-8", "replace")

    for (scope, name), variable in VARIABLES.items():
        if scope is None and name in module.__dict__:
            variable["final"] = snapshot(module.__dict__[name])
            variable["holds"] = kind_of(module.__dict__[name])
    known = {name for _, name in VARIABLES} | {p for f in FUNCTIONS for p in f["params"]}
    allowed = {None} | {f["name"] for f in unique if f["simple"]}
    def trim(entry):
        return {**entry, "names": [n for n in entry["names"] if n in known]}
    def way(v):
        if not v["numbers"] or v["assigned"] < 2:
            return None
        return "goes up and down" if v["up"] and v["down"] else "increases" if v["up"] else "decreases" if v["down"] else "stays the same"
    emit({
        "ok": True, "stdout": stdout, "sorts": STATE["sorts"], "nestedLoops": instrument.nested,
        "functions": [{
            "name": f["name"], "line": f["line"], "params": f["params"], "calls": f["calls"], "callers": sorted(f["callers"]),
            "callsItself": "itself" in f["callers"], "mentionsItself": f["mentionsItself"],
            "firstCall": f["name"] + "(" + ", ".join(f["args"]) + ")" if f["args"] is not None and not f["varied"] and None not in f["args"] else None,
            "returned": observed(f["returned"][0]) if f["returned"] and f["returned"][0] is not None else None,
        } for f in unique if f["simple"]],
        "loops": [trim({**l, "count": COUNTS[l["count"]]}) for l in LOOPS],
        "branches": [trim({**b, "checked": COUNTS[b["checked"]], "taken": COUNTS[b["taken"]]}) for b in BRANCHES],
        "variables": [{
            "name": name, "scope": scope, "line": v["line"], "final": observed(v["final"][0]) if v["final"] else None,
            "holds": v["holds"], "writtenOut": v["written"] and v["assigned"] == 1, "values": v["values"] if v["numbers"] else [], "direction": way(v), "assigned": v["assigned"],
        } for (scope, name), v in VARIABLES.items() if scope in allowed],
        "parameters": [{"name": p, "scope": f["name"], "holds": f["holds"].get(p)} for f in unique if f["simple"] and f["calls"] for p in f["params"]],
    })

main()
`;

/** The program to run: the probe with the student's source inside it as data. */
export function buildProbeProgram(source: string, nonce: string, { reverse = false }: { reverse?: boolean } = {}): string {
  // A JSON string is also a valid Python string literal.
  const payload = JSON.stringify(JSON.stringify({ source, nonce, reverse }));
  return PROBE.replace('__PAYLOAD__', () => payload);
}

/** What the probe reported, or why nothing can be taken from this run. */
export function readProbeResult(result: RunResult, nonce: string): ProbeResult {
  if (result.compileError || result.timedOut || result.outputLimited || result.exitCode !== 0) {
    return { ok: false, reason: result.timedOut ? 'took too long to follow' : 'could not be followed' };
  }
  const at = result.stdout.lastIndexOf(nonce);
  if (at < 0) return { ok: false, reason: 'could not be followed' };
  try {
    const report = JSON.parse(result.stdout.slice(at + nonce.length)) as ProbeResult;
    return report?.ok === true || typeof (report as { reason?: unknown })?.reason === 'string' ? report : { ok: false, reason: 'could not be followed' };
  } catch {
    return { ok: false, reason: 'could not be followed' };
  }
}
