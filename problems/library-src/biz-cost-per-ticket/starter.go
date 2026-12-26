package main

import (
	"encoding/json"
	"fmt"
	"os"
	"strings"
)

type input struct {
	Tickets []int    `json:"tickets"`
	Rate    int      `json:"rate"`
	Penalty int      `json:"penalty"`
	Target  int      `json:"target"`
	Shifts  [][3]int `json:"shifts"`
}

// Rupees per ticket with two decimals, halves rounded up; 0.00 when there are no tickets.
func perTicket(total, tickets int) string {
	paise := 0
	if tickets != 0 {
		paise = (total*200 + tickets) / (2 * tickets)
	}
	return fmt.Sprintf("%d.%02d", paise/100, paise%100)
}

// Return the four output lines.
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
