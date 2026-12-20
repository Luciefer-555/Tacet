def main():
    data = json.loads(sys.stdin.read())
    output, weights = attention(data["Q"], data["K"], data["V"])
    print("weights")
    print_matrix(weights)
    print("output")
    print_matrix(output)


main()
