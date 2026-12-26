using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json;

class Program
{
    // Rupees per ticket with two decimals, halves rounded up; 0.00 when there are no tickets.
    static string PerTicket(long total, long tickets)
    {
        long paise = tickets != 0 ? (total * 200 + tickets) / (2 * tickets) : 0;
        return $"{paise / 100}.{paise % 100:D2}";
    }

    // The lowest (cost, shifts booked), where an empty hour h costs saved[h].
    static (long, int) CheapestBooking(List<long> saved, List<int[]> shifts)
    {
        var best = new List<(long, int)> { (0, 0) };
        for (int hour = 1; hour <= saved.Count; hour++)
        {
            var pick = (best[hour - 1].Item1 + saved[hour - 1], best[hour - 1].Item2);
            foreach (var shift in shifts)
            {
                int start = shift[0], end = shift[1];
                if (start < hour && hour <= end)
                {
                    var choice = (best[start].Item1 + shift[2], best[start].Item2 + 1);
                    if (choice.CompareTo(pick) < 0) pick = choice;
                }
            }
            best.Add(pick);
        }
        return best[^1];
    }

    static string[] Solve(JsonElement data)
    {
        var tickets = data.GetProperty("tickets").EnumerateArray().Select(v => (long)v.GetInt32()).ToList();
        long rate = data.GetProperty("rate").GetInt32(), penalty = data.GetProperty("penalty").GetInt32();
        var saved = tickets.Select(count => Math.Min(count, rate) * penalty).ToList();
        long unavoidable = tickets.Sum(count => Math.Max(count - rate, 0) * penalty);
        var shifts = data.GetProperty("shifts").EnumerateArray().Select(row => row.EnumerateArray().Select(v => v.GetInt32()).ToArray()).ToList();
        var (cost, booked) = CheapestBooking(saved, shifts);
        long total = unavoidable + cost;
        bool met = total <= data.GetProperty("target").GetInt32() * tickets.Sum();
        return new[] { $"total {total}", "per ticket " + PerTicket(total, tickets.Sum()), $"shifts {booked}", "target " + (met ? "met" : "missed") };
    }

    static void Main()
    {
        var data = JsonDocument.Parse(Console.In.ReadToEnd()).RootElement;
        Console.WriteLine(string.Join("\n", Solve(data)));
    }
}
