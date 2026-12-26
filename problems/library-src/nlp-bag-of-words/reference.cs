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

    static List<string> BuildVocabulary(List<List<string>> train, int minDf)
    {
        var documentFrequency = new Dictionary<string, int>(StringComparer.Ordinal);
        foreach (var doc in train)
            foreach (var word in doc.Distinct())
                documentFrequency[word] = documentFrequency.GetValueOrDefault(word) + 1;
        var vocabulary = documentFrequency.Where(p => p.Value >= minDf).Select(p => p.Key).ToList();
        vocabulary.Sort(StringComparer.Ordinal);
        return vocabulary;
    }

    static IEnumerable<int> Vectorize(List<string> doc, List<string> vocabulary)
    {
        var counts = new Dictionary<string, int>(StringComparer.Ordinal);
        foreach (var word in doc) counts[word] = counts.GetValueOrDefault(word) + 1;
        return vocabulary.Select(word => counts.GetValueOrDefault(word));
    }

    static void Main()
    {
        var data = JsonDocument.Parse(Console.In.ReadToEnd()).RootElement;
        var train = data.GetProperty("train").EnumerateArray().Select(Strings).ToList();
        var vocabulary = BuildVocabulary(train, data.GetProperty("min_df").GetInt32());
        Console.WriteLine(Dumps(vocabulary));
        foreach (var doc in data.GetProperty("test").EnumerateArray())
            Console.WriteLine(string.Join(" ", Vectorize(Strings(doc), vocabulary)));
    }
}
