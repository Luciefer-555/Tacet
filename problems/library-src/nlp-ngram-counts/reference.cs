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
    static int CompareGrams(string[] a, string[] b)
    {
        for (int i = 0; i < Math.Min(a.Length, b.Length); i++)
        {
            int order = string.CompareOrdinal(a[i], b[i]);
            if (order != 0) return order;
        }
        return a.Length - b.Length;
    }

    static List<Row> TopNgrams(List<string> tokens, int n, bool pad, int top)
    {
        if (pad)
            tokens = Enumerable.Repeat("<s>", n - 1).Concat(tokens).Concat(Enumerable.Repeat("</s>", n - 1)).ToList();
        var counts = new Dictionary<string, Row>(StringComparer.Ordinal);
        for (int start = 0; start + n <= tokens.Count; start++)
        {
            var gram = tokens.GetRange(start, n).ToArray();
            var key = JsonSerializer.Serialize(gram);
            if (!counts.TryGetValue(key, out var row)) counts[key] = row = new Row { Gram = gram };
            row.Count++;
        }
        var rows = counts.Values.ToList();
        rows.Sort((a, b) => a.Count != b.Count ? b.Count - a.Count : CompareGrams(a.Gram, b.Gram));
        return rows.Take(Math.Max(top, 0)).ToList();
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
