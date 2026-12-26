using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json;

class Program
{
    static int Int(JsonElement data, string name) => data.GetProperty(name).GetInt32();

    static int[][] Rows(JsonElement data, string name) =>
        data.GetProperty(name).EnumerateArray().Select(row => row.EnumerateArray().Select(v => v.GetInt32()).ToArray()).ToArray();

    // Return the output lines.
    static List<string> Solve(JsonElement data)
    {
        throw new NotImplementedException("Solve");
    }

    static void Main()
    {
        var data = JsonDocument.Parse(Console.In.ReadToEnd()).RootElement;
        Console.WriteLine(string.Join("\n", Solve(data)));
    }
}
