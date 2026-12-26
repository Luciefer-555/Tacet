import * as fs from "fs";

interface Data {
  limit: number; window: number; price: number; budget: number; goal: number;
  outages: [number, number][]; policies: [number, number, number][]; jobs: [number, number][];
}

function replay(data: Data, policy: [number, number, number]): { delivered: number; calls: number[] } {
  const [base, cap, attempts] = policy;
  const { limit, window } = data;
  const affordable = Math.floor(data.budget / data.price);
  // [second at which the job wants a call, job index]
  const wants: [number, number][] = data.jobs.map(([arrival], index): [number, number] => [arrival, index]);
  const tries = data.jobs.map(() => 0);
  const calls: number[] = [];
  const recent: number[] = [];
  let delivered = 0;
  while (wants.length > 0) {
    let next = 0;
    for (let i = 1; i < wants.length; i++) {
      if (wants[i][0] < wants[next][0] || (wants[i][0] === wants[next][0] && wants[i][1] < wants[next][1])) next = i;
    }
    const [[t, index]] = wants.splice(next, 1);
    const [arrival, patience] = data.jobs[index];
    if (t > arrival + patience || calls.length === affordable) continue;
    while (recent.length > 0 && recent[0] <= t - window) recent.shift();
    if (recent.length >= limit) {
      wants.push([recent[0] + window, index]);
      continue;
    }
    calls.push(t);
    recent.push(t);
    tries[index] += 1;
    if (!data.outages.some(([start, end]) => start <= t && t < end)) delivered += 1;
    else if (tries[index] < attempts) wants.push([t + Math.min(cap, base * 2 ** (tries[index] - 1)), index]);
  }
  return { delivered, calls };
}

function solve(data: Data): string[] {
  const lines: string[] = [];
  let best = null as { calls: number; number: number } | null;
  data.policies.forEach((policy, i) => {
    const { delivered, calls } = replay(data, policy);
    lines.push(`policy ${i + 1} delivered ${delivered} calls ${calls.length}`);
    if (delivered * 100 >= data.goal * data.jobs.length && (best === null || calls.length < best.calls)) best = { calls: calls.length, number: i + 1 };
  });
  lines.push(best === null ? "choose none" : `choose ${best.number} cost ${best.calls * data.price}`);
  return lines;
}

console.log(solve(JSON.parse(fs.readFileSync(0, "utf8"))).join("\n"));
