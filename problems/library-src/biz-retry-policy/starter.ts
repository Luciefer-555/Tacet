import * as fs from "fs";

interface Data {
  limit: number; window: number; price: number; budget: number; goal: number;
  outages: [number, number][]; policies: [number, number, number][]; jobs: [number, number][];
}

function solve(data: Data): string[] {
  // Return the output lines.
  throw new Error("solve");
}

console.log(solve(JSON.parse(fs.readFileSync(0, "utf8"))).join("\n"));
