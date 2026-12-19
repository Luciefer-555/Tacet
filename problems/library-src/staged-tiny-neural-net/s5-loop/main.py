def main():
    data = json.loads(sys.stdin.read())
    X, y = data["X"], data["y"]
    reported, params = train(read_params(data), X, y, data["lr"], data["epochs"], data["report_every"])
    for epoch, loss in reported:
        print("epoch %d loss %s" % (epoch, fmt(loss)))
    print("final loss %s" % fmt(cross_entropy(forward(params, X)["z2"], y)))
    correct = sum(1 for guess, label in zip(predict(params, X), y) if guess == label)
    print("accuracy %d/%d" % (correct, len(y)))


main()
