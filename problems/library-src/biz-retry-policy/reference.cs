using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json;

class Program
{
    static int Int(JsonElement data, string name) => data.GetProperty(name).GetInt32();

    static int[][] Rows(JsonElement data, string name) =>
        data.GetProperty(name).EnumerateArray().Select(row => row.EnumerateArray().Select(v => v.GetInt32()).ToArray()).ToArray();

    static (int, int) Replay(JsonElement data, int[] policy)
    {
        int first = policy[0], cap = policy[1], attempts = policy[2];
        int limit = Int(data, "limit"), window = Int(data, "window");
        int affordable = Int(data, "budget") / Int(data, "price");
        var jobs = Rows(data, "jobs");
        var outages = Rows(data, "outages");
        var wants = new PriorityQueue<int, (int, int)>();
        for (int i = 0; i < jobs.Length; i++) wants.Enqueue(i, (jobs[i][0], i));
        var tries = new int[jobs.Length];
        var recent = new Queue<int>();
        int calls = 0, delivered = 0;
        while (wants.TryDequeue(out int index, out var key))
        {
            int t = key.Item1;
            if (t > jobs[index][0] + jobs[index][1] || calls == affordable) continue;
            while (recent.Count > 0 && recent.Peek() <= t - window) recent.Dequeue();
            if (recent.Count >= limit)
            {
                wants.Enqueue(index, (recent.Peek() + window, index));
                continue;
            }
            calls++;
            recent.Enqueue(t);
            tries[index]++;
            if (!outages.Any(o => o[0] <= t && t < o[1])) delivered++;
            else if (tries[index] < attempts)
            {
                long delay = first;
                for (int i = 1; i < tries[index] && delay < cap; i++) delay *= 2;
                wants.Enqueue(index, (t + (int)Math.Min(cap, delay), index));
            }
        }
        return (delivered, calls);
    }

    static List<string> Solve(JsonElement data)
    {
        var lines = new List<string>();
        int bestCalls = 0, bestNumber = 0, number = 0;
        foreach (var policy in Rows(data, "policies"))
        {
            number++;
            var (delivered, calls) = Replay(data, policy);
            lines.Add($"policy {number} delivered {delivered} calls {calls}");
            if (delivered * 100 >= Int(data, "goal") * Rows(data, "jobs").Length && (bestNumber == 0 || calls < bestCalls))
            {
                bestCalls = calls;
                bestNumber = number;
            }
        }
        lines.Add(bestNumber == 0 ? "choose none" : $"choose {bestNumber} cost {bestCalls * Int(data, "price")}");
        return lines;
    }

    static void Main()
    {
        var data = JsonDocument.Parse(Console.In.ReadToEnd()).RootElement;
        Console.WriteLine(string.Join("\n", Solve(data)));
    }
}
