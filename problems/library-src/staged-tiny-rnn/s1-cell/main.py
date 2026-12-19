def main():
    data = json.loads(sys.stdin.read())
    print_matrix([rnn_cell(data["Wx"], data["Wh"], data["b"], data["x"], data["h"])])


main()
