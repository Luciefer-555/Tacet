const fs = require("fs");

// Rupees per ticket with two decimals, halves rounded up; 0.00 when there are no tickets.
function perTicket(total, tickets) {
  const paise = tickets ? Math.floor((total * 200 + tickets) / (2 * tickets)) : 0;
  return Math.floor(paise / 100) + "." + String(paise % 100).padStart(2, "0");
}

const cheaper = (a, b) => a[0] - b[0] || a[1] - b[1];

// The lowest [cost, shifts booked], where an empty hour h costs saved[h].
function cheapestBooking(saved, shifts) {
  const best = [[0, 0]];
  for (let hour = 1; hour <= saved.length; hour++) {
    let pick = [best[hour - 1][0] + saved[hour - 1], best[hour - 1][1]];
    for (const [start, end, cost] of shifts) {
      if (start < hour && hour <= end) {
        const choice = [best[start][0] + cost, best[start][1] + 1];
        if (cheaper(choice, pick) < 0) pick = choice;
      }
    }
    best.push(pick);
  }
  return best[best.length - 1];
}

function solve(data) {
  const { tickets, rate, penalty } = data;
  const saved = tickets.map((count) => Math.min(count, rate) * penalty);
  const unavoidable = tickets.reduce((sum, count) => sum + Math.max(count - rate, 0) * penalty, 0);
  const [cost, booked] = cheapestBooking(saved, data.shifts);
  const total = unavoidable + cost;
  const all = tickets.reduce((sum, count) => sum + count, 0);
  return [`total ${total}`, "per ticket " + perTicket(total, all), `shifts ${booked}`, "target " + (total <= data.target * all ? "met" : "missed")];
}

console.log(solve(JSON.parse(fs.readFileSync(0, "utf8"))).join("\n"));
