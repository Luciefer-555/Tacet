package main

import (
	"encoding/json"
	"fmt"
	"os"
	"strings"
	"unicode"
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

func isAlnum(r rune) bool { return unicode.IsLetter(r) || unicode.IsNumber(r) }

func joinsWord(chars []rune, j int) bool {
	char := chars[j]
	if isAlnum(char) {
		return true
	}
	if j+1 >= len(chars) {
		return false
	}
	before, after := chars[j-1], chars[j+1]
	if char == '\'' {
		return unicode.IsLetter(before) && unicode.IsLetter(after)
	}
	if char == '.' || char == ',' {
		return unicode.IsDigit(before) && unicode.IsDigit(after)
	}
	return false
}

func tokenize(text string) []string {
	chars := []rune(text)
	tokens := []string{}
	for i := 0; i < len(chars); {
		switch {
		case unicode.IsSpace(chars[i]):
			i++
		case isAlnum(chars[i]):
			j := i + 1
			for j < len(chars) && joinsWord(chars, j) {
				j++
			}
			tokens = append(tokens, string(chars[i:j]))
			i = j
		default:
			tokens = append(tokens, string(chars[i]))
			i++
		}
	}
	return tokens
}

func main() {
	var data struct {
		Text string `json:"text"`
	}
	if err := json.NewDecoder(os.Stdin).Decode(&data); err != nil {
		panic(err)
	}
	fmt.Println(dumps(tokenize(data.Text)))
}
