const fs = require("fs");

// The stages in an order where each comes after everything it waits for.
function buildOrder(waitsFor) {
  const order = [];
  const placed = new Set();
  const place = (name) => {
    if (placed.has(name)) return;
    placed.add(name);
    for (const other of waitsFor.get(name)) place(other);
    order.push(name);
  };
  for (const name of waitsFor.keys()) place(name);
  return order;
}

// When each stage of one checkout finishes.
function finishTimes(order, waitsFor, took) {
  const finish = new Map();
  for (const name of order) finish.set(name, took.get(name) + Math.max(0, ...waitsFor.get(name).map((other) => finish.get(other))));
  return finish;
}

function p95(latencies) {
  return [...latencies].sort((a, b) => a - b)[Math.floor((95 * latencies.length + 99) / 100) - 1];
}

// Walk back from the last stage to finish, always to the wait that ended last.
function criticalPath(waitsFor, finish) {
  const path = [];
  let candidates = [...finish.keys()];
  while (candidates.length > 0) {
    let name = candidates[0];
    for (const stage of candidates) {
      if (finish.get(stage) > finish.get(name) || (finish.get(stage) === finish.get(name) && stage < name)) name = stage;
    }
    path.push(name);
    candidates = waitsFor.get(name);
  }
  return path.reverse();
}

// The p95 after applying the chosen fixes.
function p95With(chosen, waitsFor, traces) {
  const waits = new Map(waitsFor);
  const caps = new Map();
  for (const [kind, stage, value] of chosen) {
    if (kind === "cache") caps.set(stage, Math.min(value, caps.get(stage) ?? value));
    else waits.set(stage, waits.get(stage).filter((other) => other !== value));
  }
  const order = buildOrder(waits);
  return p95(traces.map((took) => {
    const capped = new Map([...took].map(([name, ms]) => [name, Math.min(ms, caps.get(name) ?? ms)]));
    return Math.max(...finishTimes(order, waits, capped).values());
  }));
}

function compareNumbers(a, b) {
  for (let i = 0; i < Math.min(a.length, b.length); i++) if (a[i] !== b[i]) return a[i] - b[i];
  return a.length - b.length;
}

// The chosen fix numbers, or null when all of them together are not enough.
function chooseFixes(fixes, target, waitsFor, traces) {
  const subsets = [];
  for (let mask = 0; mask < 1 << fixes.length; mask++) {
    const numbers = [];
    for (let i = 0; i < fixes.length; i++) if ((mask >> i) & 1) numbers.push(i + 1);
    subsets.push({ days: numbers.reduce((sum, n) => sum + fixes[n - 1][3], 0), numbers });
  }
  subsets.sort((a, b) => a.days - b.days || compareNumbers(a.numbers, b.numbers));
  let best = null;
  for (const { days, numbers } of subsets) {
    if (best !== null && days > best.days) break;
    const after = p95With(numbers.map((n) => fixes[n - 1]), waitsFor, traces);
    if (after <= target && (best === null || days < best.days || (days === best.days && (after < best.after || (after === best.after && compareNumbers(numbers, best.numbers) < 0))))) {
      best = { days, after, numbers };
    }
  }
  return best === null ? null : best.numbers;
}

function solve(data) {
  const names = data.stages.map(([name]) => name);
  const waitsFor = new Map(data.stages.map(([name, others]) => [name, [...others]]));
  const traces = data.traces.map((row) => new Map(names.map((name, i) => [name, row[i]])));
  const fixes = data.fixes;

  const order = buildOrder(waitsFor);
  const finishes = traces.map((took) => finishTimes(order, waitsFor, took));
  const latencies = finishes.map((finish) => Math.max(...finish.values()));
  const before = p95(latencies);
  const path = criticalPath(waitsFor, finishes[latencies.indexOf(before)]);

  const numbers = chooseFixes(fixes, data.target, waitsFor, traces);
  const applied = numbers === null ? fixes.map((_, i) => i + 1) : numbers;
  const chosen = applied.map((n) => fixes[n - 1]);
  const label = numbers === null ? "impossible" : numbers.join(" ") || "none";
  return [
    `before ${before}`,
    "path " + path.join(" > "),
    "fixes " + label,
    `days ${chosen.reduce((sum, fix) => sum + fix[3], 0)}`,
    `after ${p95With(chosen, waitsFor, traces)}`,
  ];
}

console.log(solve(JSON.parse(fs.readFileSync(0, "utf8"))).join("\n"));
