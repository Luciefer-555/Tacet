package main

import (
	"encoding/json"
	"fmt"
	"os"
	"strings"
)

type input struct {
	Target int       `json:"target"`
	Stages [][2]any  `json:"stages"`
	Traces [][]int   `json:"traces"`
	Fixes  [][4]any  `json:"fixes"`
}

// One fix: kind "cache" caps a stage's time, the other kind drops a wait.
type fix struct {
	kind, stage string
	limit       int
	other       string
	days        int
}

func readFixes(raw [][4]any) []fix {
	fixes := []fix{}
	for _, row := range raw {
		f := fix{kind: row[0].(string), stage: row[1].(string), days: int(row[3].(float64))}
		if f.kind == "cache" {
			f.limit = int(row[2].(float64))
		} else {
			f.other = row[2].(string)
		}
		fixes = append(fixes, f)
	}
	return fixes
}

// Return the five output lines.
func solve(data input) []string {
	panic("solve")
}

func main() {
	var data input
	if err := json.NewDecoder(os.Stdin).Decode(&data); err != nil {
		panic(err)
	}
	fmt.Println(strings.Join(solve(data), "\n"))
}
