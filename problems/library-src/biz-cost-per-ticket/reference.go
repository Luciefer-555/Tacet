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

type booking struct{ cost, count int }

// The lowest cost and shifts booked, where an empty hour h costs saved[h].
func cheapestBooking(saved []int, shifts [][3]int) booking {
	best := []booking{{0, 0}}
	for hour := 1; hour <= len(saved); hour++ {
		pick := booking{best[hour-1].cost + saved[hour-1], best[hour-1].count}
		for _, shift := range shifts {
			start, end, cost := shift[0], shift[1], shift[2]
			if start < hour && hour <= end {
				choice := booking{best[start].cost + cost, best[start].count + 1}
				if choice.cost < pick.cost || (choice.cost == pick.cost && choice.count < pick.count) {
					pick = choice
				}
			}
		}
		best = append(best, pick)
	}
	return best[len(best)-1]
}

func solve(data input) []string {
	saved := []int{}
	unavoidable, all := 0, 0
	for _, count := range data.Tickets {
		saved = append(saved, min(count, data.Rate)*data.Penalty)
		unavoidable += max(count-data.Rate, 0) * data.Penalty
		all += count
	}
	booked := cheapestBooking(saved, data.Shifts)
	total := unavoidable + booked.cost
	target := "missed"
	if total <= data.Target*all {
		target = "met"
	}
	return []string{
		fmt.Sprintf("total %d", total),
		"per ticket " + perTicket(total, all),
		fmt.Sprintf("shifts %d", booked.count),
		"target " + target,
	}
}

func main() {
	var data input
	if err := json.NewDecoder(os.Stdin).Decode(&data); err != nil {
		panic(err)
	}
	fmt.Println(strings.Join(solve(data), "\n"))
}
