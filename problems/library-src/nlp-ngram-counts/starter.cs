using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json;

class Row
{
    public string[] Gram;
    public int Count;
}

class Program
{
    // Return the rows already ordered and cut to top.
    static List<Row> TopNgrams(List<string> tokens, int n, bool pad, int top)
    {
        throw new NotImplementedException("TopNgrams");
    }

    static void Main()
    {
        var data = JsonDocument.Parse(Console.In.ReadToEnd()).RootElement;
        var tokens = data.GetProperty("tokens").EnumerateArray().Select(e => e.GetString()).ToList();
        var rows = TopNgrams(tokens, data.GetProperty("n").GetInt32(), data.GetProperty("pad").GetBoolean(), data.GetProperty("top").GetInt32());
        if (rows.Count == 0) Console.WriteLine("(none)");
        foreach (var row in rows) Console.WriteLine(row.Count + "\t" + string.Join(" ", row.Gram));
    }
}
