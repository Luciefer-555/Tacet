import * as fs from "fs";

type Waits = Map<string, string[]>;
type Took = Map<string, number>;
type Fix = [string, string, any, number];
interface Data { target: number; stages: [string, string[]][]; traces: number[][]; fixes: Fix[] }
interface Best { days: number; after: number; numbers: number[] }

function solve(data: Data): string[] {
  // Return the five output lines.
  throw new Error("solve");
}

console.log(solve(JSON.parse(fs.readFileSync(0, "utf8"))).join("\n"));
