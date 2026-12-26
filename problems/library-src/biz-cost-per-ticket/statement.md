A support desk has one seat. When somebody sits in it, tickets get answered; when
nobody does, or when more tickets arrive in an hour than one person can answer, the
company pays the customer a penalty per unanswered ticket (Rs. {{penalty}} in the
first example). Agencies offer shifts at fixed prices. Leaving an hour empty is
sometimes the right decision. Find the booking with the lowest cost per ticket.

Input: one JSON object on stdin.

- `tickets`: how many tickets arrive in each hour, starting with hour 0.
- `rate`: the most tickets the person in the seat can answer in one hour.
- `penalty`: the cost of one unanswered ticket, in rupees.
- `shifts`: a list of `[start, end, cost]`. Booking a shift puts somebody in the seat
  for every hour `h` with `start <= h < end`, for `cost` rupees in total.
- `target`: the cost per ticket the business wants, in rupees.

Tickets do not carry over to the next hour. Shifts may overlap, but there is only
one seat, so two shifts in the same hour still answer at most `rate` tickets. Each
shift can be booked once.

**Scoring.** The total cost is the price of the booked shifts plus `penalty` for
every unanswered ticket. Find the lowest possible total cost. If several bookings
reach it, use the one with the fewest shifts. The target is met when
`total cost <= target * number of tickets`.

Output: four lines. The per-ticket helper in the starter code formats the second one.

```
total <lowest total cost in rupees>
per ticket <total cost divided by the number of tickets>
shifts <number of shifts booked>
target <met or missed>
```

@@EXAMPLE@@

At most 168 hours and 300 shifts. Every shift covers at least one hour and ends
within the hours given. Use only the standard library of your language.
