package main

import (
	"encoding/json"
	"fmt"
	"os"
	"sort"
	"strconv"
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

func buildVocabulary(train [][]string, minDf int) []string {
	documentFrequency := map[string]int{}
	for _, doc := range train {
		seen := map[string]bool{}
		for _, word := range doc {
			if !seen[word] {
				seen[word] = true
				documentFrequency[word]++
			}
		}
	}
	vocabulary := []string{}
	for word, df := range documentFrequency {
		if df >= minDf {
			vocabulary = append(vocabulary, word)
		}
	}
	sort.Strings(vocabulary)
	return vocabulary
}

func vectorize(doc []string, vocabulary []string) []string {
	counts := map[string]int{}
	for _, word := range doc {
		counts[word]++
	}
	row := make([]string, len(vocabulary))
	for i, word := range vocabulary {
		row[i] = strconv.Itoa(counts[word])
	}
	return row
}

func main() {
	var data struct {
		Train [][]string `json:"train"`
		Test  [][]string `json:"test"`
		MinDf int        `json:"min_df"`
	}
	if err := json.NewDecoder(os.Stdin).Decode(&data); err != nil {
		panic(err)
	}
	vocabulary := buildVocabulary(data.Train, data.MinDf)
	fmt.Println(dumps(vocabulary))
	for _, doc := range data.Test {
		fmt.Println(strings.Join(vectorize(doc, vocabulary), " "))
	}
}
