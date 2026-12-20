def main():
    data = json.loads(sys.stdin.read())
    ids = encode(data["text"], data["vocab"], data["max_len"])
    print_matrix(add_positions(embed(ids, data["table"])))


main()
