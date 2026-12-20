def main():
    data = json.loads(sys.stdin.read())
    mask = attention_mask(data["key_ids"], len(data["X"]), data["causal"])
    print_matrix(multi_head_attention(data["X"], data["params"], data["heads"], mask))


main()
