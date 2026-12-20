def main():
    data = json.loads(sys.stdin.read())
    mask = attention_mask(data["key_ids"], len(data["X"]), False)
    print_matrix(encoder_block(data["X"], data["params"], data["heads"], mask))


main()
