package main

import (
	"encoding/json"
	"fmt"
	"os"
	"slices"
	"strconv"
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

// The stages in an order where each comes after everything it waits for.
func buildOrder(names []string, waitsFor map[string][]string) []string {
	order := []string{}
	placed := map[string]bool{}
	var place func(string)
	place = func(name string) {
		if placed[name] {
			return
		}
		placed[name] = true
		for _, other := range waitsFor[name] {
			place(other)
		}
		order = append(order, name)
	}
	for _, name := range names {
		place(name)
	}
	return order
}

// When each stage of one checkout finishes, and when the last one does.
func finishTimes(order []string, waitsFor map[string][]string, took map[string]int) (map[string]int, int) {
	finish := map[string]int{}
	latest := 0
	for _, name := range order {
		start := 0
		for _, other := range waitsFor[name] {
			start = max(start, finish[other])
		}
		finish[name] = took[name] + start
		latest = max(latest, finish[name])
	}
	return finish, latest
}

func p95(latencies []int) int {
	sorted := slices.Clone(latencies)
	slices.Sort(sorted)
	return sorted[(95*len(sorted)+99)/100-1]
}

// Walk back from the last stage to finish, always to the wait that ended last.
func criticalPath(names []string, waitsFor map[string][]string, finish map[string]int) []string {
	path := []string{}
	for candidates := names; len(candidates) > 0; {
		name := candidates[0]
		for _, stage := range candidates {
			if finish[stage] > finish[name] || (finish[stage] == finish[name] && stage < name) {
				name = stage
			}
		}
		path = append(path, name)
		candidates = waitsFor[name]
	}
	slices.Reverse(path)
	return path
}

// The p95 after applying the chosen fixes.
func p95With(chosen []fix, names []string, waitsFor map[string][]string, traces []map[string]int) int {
	waits := map[string][]string{}
	for _, name := range names {
		waits[name] = waitsFor[name]
	}
	caps := map[string]int{}
	for _, f := range chosen {
		if f.kind == "cache" {
			if current, seen := caps[f.stage]; !seen || f.limit < current {
				caps[f.stage] = f.limit
			}
			continue
		}
		kept := []string{}
		for _, other := range waits[f.stage] {
			if other != f.other {
				kept = append(kept, other)
			}
		}
		waits[f.stage] = kept
	}
	order := buildOrder(names, waits)
	latencies := []int{}
	for _, took := range traces {
		capped := map[string]int{}
		for _, name := range names {
			capped[name] = took[name]
			if limit, seen := caps[name]; seen {
				capped[name] = min(took[name], limit)
			}
		}
		_, latest := finishTimes(order, waits, capped)
		latencies = append(latencies, latest)
	}
	return p95(latencies)
}

type subset struct {
	days    int
	numbers []int
}

// The chosen fix numbers, and false when all of them together are not enough.
func chooseFixes(fixes []fix, target int, names []string, waitsFor map[string][]string, traces []map[string]int) ([]int, bool) {
	subsets := []subset{}
	for mask := 0; mask < 1<<len(fixes); mask++ {
		s := subset{numbers: []int{}}
		for i := range fixes {
			if mask>>i&1 == 1 {
				s.numbers = append(s.numbers, i+1)
				s.days += fixes[i].days
			}
		}
		subsets = append(subsets, s)
	}
	slices.SortFunc(subsets, func(a, b subset) int {
		if a.days != b.days {
			return a.days - b.days
		}
		return slices.Compare(a.numbers, b.numbers)
	})
	found := false
	var best subset
	bestAfter := 0
	for _, s := range subsets {
		if found && s.days > best.days {
			break
		}
		chosen := []fix{}
		for _, n := range s.numbers {
			chosen = append(chosen, fixes[n-1])
		}
		after := p95With(chosen, names, waitsFor, traces)
		if after <= target && (!found || s.days < best.days || (s.days == best.days && (after < bestAfter || (after == bestAfter && slices.Compare(s.numbers, best.numbers) < 0)))) {
			found, best, bestAfter = true, s, after
		}
	}
	return best.numbers, found
}

func solve(data input) []string {
	names := []string{}
	waitsFor := map[string][]string{}
	for _, stage := range data.Stages {
		name := stage[0].(string)
		names = append(names, name)
		waitsFor[name] = []string{}
		for _, other := range stage[1].([]any) {
			waitsFor[name] = append(waitsFor[name], other.(string))
		}
	}
	traces := []map[string]int{}
	for _, row := range data.Traces {
		took := map[string]int{}
		for i, name := range names {
			took[name] = row[i]
		}
		traces = append(traces, took)
	}
	fixes := readFixes(data.Fixes)

	order := buildOrder(names, waitsFor)
	finishes := []map[string]int{}
	latencies := []int{}
	for _, took := range traces {
		finish, latest := finishTimes(order, waitsFor, took)
		finishes = append(finishes, finish)
		latencies = append(latencies, latest)
	}
	before := p95(latencies)
	path := criticalPath(names, waitsFor, finishes[slices.Index(latencies, before)])

	numbers, found := chooseFixes(fixes, data.Target, names, waitsFor, traces)
	applied := numbers
	if !found {
		applied = []int{}
		for i := range fixes {
			applied = append(applied, i+1)
		}
	}
	chosen := []fix{}
	days := 0
	for _, n := range applied {
		chosen = append(chosen, fixes[n-1])
		days += fixes[n-1].days
	}
	label := "impossible"
	if found {
		parts := []string{}
		for _, n := range numbers {
			parts = append(parts, strconv.Itoa(n))
		}
		label = strings.Join(parts, " ")
		if label == "" {
			label = "none"
		}
	}
	return []string{
		fmt.Sprintf("before %d", before),
		"path " + strings.Join(path, " > "),
		"fixes " + label,
		fmt.Sprintf("days %d", days),
		fmt.Sprintf("after %d", p95With(chosen, names, waitsFor, traces)),
	}
}

func main() {
	var data input
	if err := json.NewDecoder(os.Stdin).Decode(&data); err != nil {
		panic(err)
	}
	fmt.Println(strings.Join(solve(data), "\n"))
}
