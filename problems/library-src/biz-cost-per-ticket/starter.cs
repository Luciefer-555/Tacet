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

    // Return the four output lines.
    static string[] Solve(JsonElement data)
    {
        throw new NotImplementedException("Solve");
    }

    static void Main()
    {
        var data = JsonDocument.Parse(Console.In.ReadToEnd()).RootElement;
        Console.WriteLine(string.Join("\n", Solve(data)));
    }
}
