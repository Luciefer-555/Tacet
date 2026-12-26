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

    const string Vowels = "aeiou";

    static bool Ends(string word, string suffix) => word.EndsWith(suffix, StringComparison.Ordinal);

    static string StripPlural(string word)
    {
        if (Ends(word, "sses")) return word[..^2];
        if (Ends(word, "ies")) return word[..^3] + "y";
        if (Ends(word, "ss") || Ends(word, "us") || Ends(word, "is")) return word;
        if (Ends(word, "s")) return word[..^1];
        return word;
    }

    static (string, bool) StripSuffix(string word)
    {
        foreach (var suffix in new[] { "ing", "ed", "ly" })
        {
            if (!Ends(word, suffix)) continue;
            var rest = word[..^suffix.Length];
            if (rest.Length >= 3 && rest.Any(c => Vowels.Contains(c))) return (rest, true);
            return (word, false);
        }
        return (word, false);
    }

    static string Stem(string input)
    {
        var word = input.ToLowerInvariant();
        if (word.Length <= 3) return word;
        var (stripped, removed) = StripSuffix(StripPlural(word));
        word = stripped;
        if (removed && word.Length >= 2 && word[^1] == word[^2] && !(Vowels + "lsz").Contains(word[^1])) word = word[..^1];
        return word;
    }

    static void Main()
    {
        var data = JsonDocument.Parse(Console.In.ReadToEnd()).RootElement;
        Console.WriteLine(Dumps(Strings(data.GetProperty("words")).Select(Stem).ToList()));
    }
}
