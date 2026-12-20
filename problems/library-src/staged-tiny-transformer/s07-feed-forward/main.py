def main():
    data = json.loads(sys.stdin.read())
    print_matrix(feed_forward(data["X"], data["W1"], data["b1"], data["W2"], data["b2"]))


main()
