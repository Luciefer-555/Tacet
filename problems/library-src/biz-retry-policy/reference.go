package main

import (
	"encoding/json"
	"fmt"
	"os"
	"slices"
	"strings"
)

type input struct {
	Limit    int      `json:"limit"`
	Window   int      `json:"window"`
	Price    int      `json:"price"`
	Budget   int      `json:"budget"`
	Goal     int      `json:"goal"`
	Outages  [][2]int `json:"outages"`
	Policies [][3]int `json:"policies"`
	Jobs     [][2]int `json:"jobs"`
}

type want struct{ t, job int }

func replay(data input, policy [3]int) (int, int) {
	base, capSeconds, attempts := policy[0], policy[1], policy[2]
	affordable := data.Budget / data.Price
	wants := []want{}
	for index, job := range data.Jobs {
		wants = append(wants, want{job[0], index})
	}
	tries := make([]int, len(data.Jobs))
	calls := 0
	recent := []int{}
	delivered := 0
	for len(wants) > 0 {
		next := 0
		for i := 1; i < len(wants); i++ {
			if wants[i].t < wants[next].t || (wants[i].t == wants[next].t && wants[i].job < wants[next].job) {
				next = i
			}
		}
		t, index := wants[next].t, wants[next].job
		wants = slices.Delete(wants, next, next+1)
		arrival, patience := data.Jobs[index][0], data.Jobs[index][1]
		if t > arrival+patience || calls == affordable {
			continue
		}
		for len(recent) > 0 && recent[0] <= t-data.Window {
			recent = recent[1:]
		}
		if len(recent) >= data.Limit {
			wants = append(wants, want{recent[0] + data.Window, index})
			continue
		}
		calls++
		recent = append(recent, t)
		tries[index]++
		down := false
		for _, outage := range data.Outages {
			if outage[0] <= t && t < outage[1] {
				down = true
			}
		}
		if !down {
			delivered++
		} else if tries[index] < attempts {
			delay := base
			for i := 1; i < tries[index] && delay < capSeconds; i++ {
				delay *= 2
			}
			wants = append(wants, want{t + min(capSeconds, delay), index})
		}
	}
	return delivered, calls
}

func solve(data input) []string {
	lines := []string{}
	bestCalls, bestNumber := 0, 0
	for i, policy := range data.Policies {
		delivered, calls := replay(data, policy)
		lines = append(lines, fmt.Sprintf("policy %d delivered %d calls %d", i+1, delivered, calls))
		if delivered*100 >= data.Goal*len(data.Jobs) && (bestNumber == 0 || calls < bestCalls) {
			bestCalls, bestNumber = calls, i+1
		}
	}
	if bestNumber == 0 {
		return append(lines, "choose none")
	}
	return append(lines, fmt.Sprintf("choose %d cost %d", bestNumber, bestCalls*data.Price))
}

func main() {
	var data input
	if err := json.NewDecoder(os.Stdin).Decode(&data); err != nil {
		panic(err)
	}
	fmt.Println(strings.Join(solve(data), "\n"))
}
