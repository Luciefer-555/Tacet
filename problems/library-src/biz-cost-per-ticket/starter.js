const fs = require("fs");

// Rupees per ticket with two decimals, halves rounded up; 0.00 when there are no tickets.
function perTicket(total, tickets) {
  const paise = tickets ? Math.floor((total * 200 + tickets) / (2 * tickets)) : 0;
  return Math.floor(paise / 100) + "." + String(paise % 100).padStart(2, "0");
}

function solve(data) {
  // Return the four output lines.
  throw new Error("solve");
}

console.log(solve(JSON.parse(fs.readFileSync(0, "utf8"))).join("\n"));
