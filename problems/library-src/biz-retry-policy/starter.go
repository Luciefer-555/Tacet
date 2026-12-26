package main

import (
	"encoding/json"
	"fmt"
	"os"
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

// Return the output lines.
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
