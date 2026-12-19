def main():
    data = json.loads(sys.stdin.read())
    logits = cnn_forward(data)
    print_matrix([logits])
    print("class %d" % max(range(len(logits)), key=lambda k: logits[k]))


main()
