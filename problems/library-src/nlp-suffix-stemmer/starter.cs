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

    static string Stem(string input)
    {
        throw new NotImplementedException("Stem");
    }

    static void Main()
    {
        var data = JsonDocument.Parse(Console.In.ReadToEnd()).RootElement;
        Console.WriteLine(Dumps(Strings(data.GetProperty("words")).Select(Stem).ToList()));
    }
}
