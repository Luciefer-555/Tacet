def main():
    data = json.loads(sys.stdin.read())
    mask = attention_mask(data["key_ids"], len(data["Q"]), data["causal"])
    output, weights = masked_attention(data["Q"], data["K"], data["V"], mask)
    print("mask")
    for row in mask:
        print(" ".join("1" if keep else "0" for keep in row))
    print("weights")
    print_matrix(weights)
    print("output")
    print_matrix(output)


main()
