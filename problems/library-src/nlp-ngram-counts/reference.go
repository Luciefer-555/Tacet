package main

import (
	"encoding/json"
	"fmt"
	"os"
	"slices"
	"strconv"
	"strings"
)

type row struct {
	gram  []string
	count int
}

func topNgrams(tokens []string, n int, pad bool, top int) []row {
	if pad {
		padded := []string{}
		for i := 0; i < n-1; i++ {
			padded = append(padded, "<s>")
		}
		padded = append(padded, tokens...)
		for i := 0; i < n-1; i++ {
			padded = append(padded, "</s>")
		}
		tokens = padded
	}
	index := map[string]int{}
	rows := []row{}
	for start := 0; start+n <= len(tokens); start++ {
		gram := tokens[start : start+n]
		parts := make([]string, len(gram))
		for i, token := range gram {
			parts[i] = strconv.Quote(token)
		}
		key := strings.Join(parts, ",")
		at, seen := index[key]
		if !seen {
			at = len(rows)
			index[key] = at
			rows = append(rows, row{gram: gram})
		}
		rows[at].count++
	}
	slices.SortFunc(rows, func(a, b row) int {
		if a.count != b.count {
			return b.count - a.count
		}
		return slices.Compare(a.gram, b.gram)
	})
	if top < len(rows) {
		rows = rows[:max(top, 0)]
	}
	return rows
}

func main() {
	var data struct {
		Tokens []string `json:"tokens"`
		N      int      `json:"n"`
		Pad    bool     `json:"pad"`
		Top    int      `json:"top"`
	}
	if err := json.NewDecoder(os.Stdin).Decode(&data); err != nil {
		panic(err)
	}
	rows := topNgrams(data.Tokens, data.N, data.Pad, data.Top)
	if len(rows) == 0 {
		fmt.Println("(none)")
	}
	for _, r := range rows {
		fmt.Printf("%d\t%s\n", r.count, strings.Join(r.gram, " "))
	}
}
