using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json;

class Program
{
    class Fix
    {
        public string Kind, Stage, Other;
        public int Limit, Days;
    }

    // The stages in an order where each comes after everything it waits for.
    static List<string> BuildOrder(List<string> names, Dictionary<string, List<string>> waitsFor)
    {
        var order = new List<string>();
        var placed = new HashSet<string>();
        void Place(string name)
        {
            if (!placed.Add(name)) return;
            foreach (var other in waitsFor[name]) Place(other);
            order.Add(name);
        }
        foreach (var name in names) Place(name);
        return order;
    }

    // When each stage of one checkout finishes.
    static Dictionary<string, int> FinishTimes(List<string> order, Dictionary<string, List<string>> waitsFor, Dictionary<string, int> took)
    {
        var finish = new Dictionary<string, int>();
        foreach (var name in order)
            finish[name] = took[name] + waitsFor[name].Select(other => finish[other]).DefaultIfEmpty(0).Max();
        return finish;
    }

    static int P95(List<int> latencies) => latencies.OrderBy(v => v).ElementAt((95 * latencies.Count + 99) / 100 - 1);

    // Walk back from the last stage to finish, always to the wait that ended last.
    static List<string> CriticalPath(List<string> names, Dictionary<string, List<string>> waitsFor, Dictionary<string, int> finish)
    {
        var path = new List<string>();
        var candidates = names;
        while (candidates.Count > 0)
        {
            var name = candidates[0];
            foreach (var stage in candidates)
                if (finish[stage] > finish[name] || (finish[stage] == finish[name] && string.CompareOrdinal(stage, name) < 0)) name = stage;
            path.Add(name);
            candidates = waitsFor[name];
        }
        path.Reverse();
        return path;
    }

    // The p95 after applying the chosen fixes.
    static int P95With(List<Fix> chosen, List<string> names, Dictionary<string, List<string>> waitsFor, List<Dictionary<string, int>> traces)
    {
        var waits = new Dictionary<string, List<string>>(waitsFor);
        var caps = new Dictionary<string, int>();
        foreach (var fix in chosen)
        {
            if (fix.Kind == "cache") caps[fix.Stage] = Math.Min(fix.Limit, caps.GetValueOrDefault(fix.Stage, fix.Limit));
            else waits[fix.Stage] = waits[fix.Stage].Where(other => other != fix.Other).ToList();
        }
        var order = BuildOrder(names, waits);
        return P95(traces.Select(took =>
        {
            var capped = took.ToDictionary(p => p.Key, p => Math.Min(p.Value, caps.GetValueOrDefault(p.Key, p.Value)));
            return FinishTimes(order, waits, capped).Values.Max();
        }).ToList());
    }

    static int CompareNumbers(List<int> a, List<int> b)
    {
        for (int i = 0; i < Math.Min(a.Count, b.Count); i++)
            if (a[i] != b[i]) return a[i] - b[i];
        return a.Count - b.Count;
    }

    // The chosen fix numbers, or null when all of them together are not enough.
    static List<int> ChooseFixes(List<Fix> fixes, int target, List<string> names, Dictionary<string, List<string>> waitsFor, List<Dictionary<string, int>> traces)
    {
        var subsets = new List<(int Days, List<int> Numbers)>();
        for (int mask = 0; mask < 1 << fixes.Count; mask++)
        {
            var numbers = Enumerable.Range(1, fixes.Count).Where(n => ((mask >> (n - 1)) & 1) == 1).ToList();
            subsets.Add((numbers.Sum(n => fixes[n - 1].Days), numbers));
        }
        subsets.Sort((a, b) => a.Days != b.Days ? a.Days - b.Days : CompareNumbers(a.Numbers, b.Numbers));
        List<int> best = null;
        int bestDays = 0, bestAfter = 0;
        foreach (var (days, numbers) in subsets)
        {
            if (best != null && days > bestDays) break;
            int after = P95With(numbers.Select(n => fixes[n - 1]).ToList(), names, waitsFor, traces);
            if (after <= target && (best == null || days < bestDays || (days == bestDays && (after < bestAfter || (after == bestAfter && CompareNumbers(numbers, best) < 0)))))
            {
                best = numbers;
                bestDays = days;
                bestAfter = after;
            }
        }
        return best;
    }

    static string[] Solve(JsonElement data)
    {
        var names = new List<string>();
        var waitsFor = new Dictionary<string, List<string>>();
        foreach (var stage in data.GetProperty("stages").EnumerateArray())
        {
            var name = stage[0].GetString();
            names.Add(name);
            waitsFor[name] = stage[1].EnumerateArray().Select(v => v.GetString()).ToList();
        }
        var traces = data.GetProperty("traces").EnumerateArray()
            .Select(row => names.Select((name, i) => (name, ms: row[i].GetInt32())).ToDictionary(p => p.name, p => p.ms))
            .ToList();
        var fixes = data.GetProperty("fixes").EnumerateArray().Select(row =>
        {
            var fix = new Fix { Kind = row[0].GetString(), Stage = row[1].GetString(), Days = row[3].GetInt32() };
            if (fix.Kind == "cache") fix.Limit = row[2].GetInt32();
            else fix.Other = row[2].GetString();
            return fix;
        }).ToList();

        var order = BuildOrder(names, waitsFor);
        var finishes = traces.Select(took => FinishTimes(order, waitsFor, took)).ToList();
        var latencies = finishes.Select(finish => finish.Values.Max()).ToList();
        int before = P95(latencies);
        var path = CriticalPath(names, waitsFor, finishes[latencies.IndexOf(before)]);

        var numbers = ChooseFixes(fixes, data.GetProperty("target").GetInt32(), names, waitsFor, traces);
        var applied = numbers ?? Enumerable.Range(1, fixes.Count).ToList();
        var chosen = applied.Select(n => fixes[n - 1]).ToList();
        var label = numbers == null ? "impossible" : numbers.Count == 0 ? "none" : string.Join(" ", numbers);
        return new[]
        {
            $"before {before}",
            "path " + string.Join(" > ", path),
            "fixes " + label,
            $"days {chosen.Sum(fix => fix.Days)}",
            $"after {P95With(chosen, names, waitsFor, traces)}",
        };
    }

    static void Main()
    {
        var data = JsonDocument.Parse(Console.In.ReadToEnd()).RootElement;
        Console.WriteLine(string.Join("\n", Solve(data)));
    }
}
