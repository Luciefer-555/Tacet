package main

import (
	"encoding/json"
	"fmt"
	"os"
	"strings"
)

type row struct {
	gram  []string
	count int
}

// Return the rows already ordered and cut to top.
func topNgrams(tokens []string, n int, pad bool, top int) []row {
	panic("topNgrams")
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
