def main():
    data = json.loads(sys.stdin.read())
    states = rnn_forward(data["Wx"], data["Wh"], data["b"], data["xs"], data["h0"])
    outputs = sequence_outputs(data["Wy"], data["by"], states)
    print(fmt(sequence_loss(outputs, data["ys"])))
    print_matrix(outputs)


main()
