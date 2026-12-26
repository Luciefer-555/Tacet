import * as fs from "fs";

interface Data { tickets: number[]; rate: number; penalty: number; target: number; shifts: [number, number, number][] }

// Rupees per ticket with two decimals, halves rounded up; 0.00 when there are no tickets.
function perTicket(total: number, tickets: number): string {
  const paise = tickets ? Math.floor((total * 200 + tickets) / (2 * tickets)) : 0;
  return Math.floor(paise / 100) + "." + String(paise % 100).padStart(2, "0");
}

const cheaper = (a: [number, number], b: [number, number]): number => a[0] - b[0] || a[1] - b[1];

// The lowest [cost, shifts booked], where an empty hour h costs saved[h].
function cheapestBooking(saved: number[], shifts: Data["shifts"]): [number, number] {
  const best: [number, number][] = [[0, 0]];
  for (let hour = 1; hour <= saved.length; hour++) {
    let pick: [number, number] = [best[hour - 1][0] + saved[hour - 1], best[hour - 1][1]];
    for (const [start, end, cost] of shifts) {
      if (start < hour && hour <= end) {
        const choice: [number, number] = [best[start][0] + cost, best[start][1] + 1];
        if (cheaper(choice, pick) < 0) pick = choice;
      }
    }
    best.push(pick);
  }
  return best[best.length - 1];
}

function solve(data: Data): string[] {
  const { tickets, rate, penalty } = data;
  const saved = tickets.map((count) => Math.min(count, rate) * penalty);
  const unavoidable = tickets.reduce((sum, count) => sum + Math.max(count - rate, 0) * penalty, 0);
  const [cost, booked] = cheapestBooking(saved, data.shifts);
  const total = unavoidable + cost;
  const all = tickets.reduce((sum, count) => sum + count, 0);
  return [`total ${total}`, "per ticket " + perTicket(total, all), `shifts ${booked}`, "target " + (total <= data.target * all ? "met" : "missed")];
}

console.log(solve(JSON.parse(fs.readFileSync(0, "utf8"))).join("\n"));
