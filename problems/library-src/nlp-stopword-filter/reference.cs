using System;
using System.Collections.Generic;
using System.Linq;
using System.Text;
using System.Text.Json;

class Program
{
    // The same text Python's json.dumps gives for a list of strings.
    static string Dumps(IEnumerable<string> list)
    {
        return "[" + string.Join(", ", list.Select(s =>
        {
            var b = new StringBuilder("\"");
            foreach (char c in s)
            {
                if (c == '"' || c == '\\') b.Append('\\').Append(c);
                else if (c == '\n') b.Append("\\n");
                else if (c == '\t') b.Append("\\t");
                else if (c == '\r') b.Append("\\r");
                else if (c < 32 || c > 126) b.Append("\\u").Append(((int)c).ToString("x4"));
                else b.Append(c);
            }
            return b.Append('"').ToString();
        })) + "]";
    }

    static List<string> Strings(JsonElement array) => array.EnumerateArray().Select(e => e.GetString()).ToList();

    static (List<string>, int) RemoveStopwords(List<string> tokens, List<string> stopwords, List<string> keep)
    {
        var drop = new HashSet<string>(stopwords.Select(word => word.ToLowerInvariant()), StringComparer.Ordinal);
        drop.ExceptWith(keep.Select(word => word.ToLowerInvariant()));
        var remaining = tokens.Where(token => !drop.Contains(token.ToLowerInvariant())).ToList();
        return (remaining, tokens.Count - remaining.Count);
    }

    static void Main()
    {
        var data = JsonDocument.Parse(Console.In.ReadToEnd()).RootElement;
        var (remaining, removed) = RemoveStopwords(Strings(data.GetProperty("tokens")), Strings(data.GetProperty("stopwords")), Strings(data.GetProperty("keep")));
        Console.WriteLine(Dumps(remaining));
        Console.WriteLine(removed);
    }
}
