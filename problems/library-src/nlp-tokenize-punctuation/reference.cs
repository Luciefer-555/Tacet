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

    static bool IsAlnum(Rune r) => Rune.IsLetter(r) || Rune.IsNumber(r);

    static bool JoinsWord(Rune[] chars, int j)
    {
        var c = chars[j];
        if (IsAlnum(c)) return true;
        if (j + 1 >= chars.Length) return false;
        var before = chars[j - 1];
        var after = chars[j + 1];
        if (c.Value == '\'') return Rune.IsLetter(before) && Rune.IsLetter(after);
        if (c.Value == '.' || c.Value == ',') return Rune.IsDigit(before) && Rune.IsDigit(after);
        return false;
    }

    static List<string> Tokenize(string text)
    {
        var chars = text.EnumerateRunes().ToArray();
        var tokens = new List<string>();
        int i = 0;
        while (i < chars.Length)
        {
            if (Rune.IsWhiteSpace(chars[i])) i++;
            else if (IsAlnum(chars[i]))
            {
                int j = i + 1;
                while (j < chars.Length && JoinsWord(chars, j)) j++;
                tokens.Add(string.Concat(chars.Skip(i).Take(j - i).Select(r => r.ToString())));
                i = j;
            }
            else
            {
                tokens.Add(chars[i].ToString());
                i++;
            }
        }
        return tokens;
    }

    static void Main()
    {
        var data = JsonDocument.Parse(Console.In.ReadToEnd()).RootElement;
        Console.WriteLine(Dumps(Tokenize(data.GetProperty("text").GetString())));
    }
}
