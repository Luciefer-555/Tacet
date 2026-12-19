def main():
    data = json.loads(sys.stdin.read())
    print_matrix(rnn_forward(data["Wx"], data["Wh"], data["b"], data["xs"], data["h0"]))


main()
