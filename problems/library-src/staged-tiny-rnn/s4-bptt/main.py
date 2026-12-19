def main():
    data = json.loads(sys.stdin.read())
    grads = bptt(data, data["xs"], data["h0"], data["ys"])
    print_matrix(grads["Wx"])
    print("---")
    print_matrix(grads["Wh"])
    print("---")
    print_matrix([grads["b"]])
    print("---")
    print_matrix(grads["Wy"])
    print("---")
    print_matrix([grads["by"]])


main()
