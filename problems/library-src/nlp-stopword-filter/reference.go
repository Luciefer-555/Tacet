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

func removeStopwords(tokens, stopwords, keep []string) ([]string, int) {
	drop := map[string]bool{}
	for _, word := range stopwords {
		drop[strings.ToLower(word)] = true
	}
	for _, word := range keep {
		delete(drop, strings.ToLower(word))
	}
	remaining := []string{}
	for _, token := range tokens {
		if !drop[strings.ToLower(token)] {
			remaining = append(remaining, token)
		}
	}
	return remaining, len(tokens) - len(remaining)
}

func main() {
	var data struct {
		Tokens    []string `json:"tokens"`
		Stopwords []string `json:"stopwords"`
		Keep      []string `json:"keep"`
	}
	if err := json.NewDecoder(os.Stdin).Decode(&data); err != nil {
		panic(err)
	}
	remaining, removed := removeStopwords(data.Tokens, data.Stopwords, data.Keep)
	fmt.Println(dumps(remaining))
	fmt.Println(removed)
}
