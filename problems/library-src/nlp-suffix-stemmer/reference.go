package main

import (
	"encoding/json"
	"fmt"
	"os"
	"strings"
	"unicode/utf16"
)

// dumps gives the same text Python's json.dumps gives for a list of strings.
func dumps(list []string) string {
	quoted := make([]string, len(list))
	for i, s := range list {
		var b strings.Builder
		b.WriteByte('"')
		for _, unit := range utf16.Encode([]rune(s)) {
			switch {
			case unit == '"' || unit == '\\':
				b.WriteByte('\\')
				b.WriteByte(byte(unit))
			case unit == '\n':
				b.WriteString("\\n")
			case unit == '\t':
				b.WriteString("\\t")
			case unit == '\r':
				b.WriteString("\\r")
			case unit < 32 || unit > 126:
				fmt.Fprintf(&b, "\\u%04x", unit)
			default:
				b.WriteByte(byte(unit))
			}
		}
		b.WriteByte('"')
		quoted[i] = b.String()
	}
	return "[" + strings.Join(quoted, ", ") + "]"
}

const vowels = "aeiou"

func stripPlural(word string) string {
	switch {
	case strings.HasSuffix(word, "sses"):
		return word[:len(word)-2]
	case strings.HasSuffix(word, "ies"):
		return word[:len(word)-3] + "y"
	case strings.HasSuffix(word, "ss") || strings.HasSuffix(word, "us") || strings.HasSuffix(word, "is"):
		return word
	case strings.HasSuffix(word, "s"):
		return word[:len(word)-1]
	}
	return word
}

func stripSuffix(word string) (string, bool) {
	for _, suffix := range []string{"ing", "ed", "ly"} {
		if strings.HasSuffix(word, suffix) {
			rest := word[:len(word)-len(suffix)]
			if len(rest) >= 3 && strings.ContainsAny(rest, vowels) {
				return rest, true
			}
			return word, false
		}
	}
	return word, false
}

func stem(input string) string {
	word := strings.ToLower(input)
	if len(word) <= 3 {
		return word
	}
	word, removed := stripSuffix(stripPlural(word))
	n := len(word)
	if removed && n >= 2 && word[n-1] == word[n-2] && !strings.ContainsRune(vowels+"lsz", rune(word[n-1])) {
		word = word[:n-1]
	}
	return word
}

func main() {
	var data struct {
		Words []string `json:"words"`
	}
	if err := json.NewDecoder(os.Stdin).Decode(&data); err != nil {
		panic(err)
	}
	stemmed := []string{}
	for _, word := range data.Words {
		stemmed = append(stemmed, stem(word))
	}
	fmt.Println(dumps(stemmed))
}
