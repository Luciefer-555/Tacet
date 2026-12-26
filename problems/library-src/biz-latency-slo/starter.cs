using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json;

class Program
{
    // Return the five output lines.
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
