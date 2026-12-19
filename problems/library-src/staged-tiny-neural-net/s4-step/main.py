def main():
    data = json.loads(sys.stdin.read())
    X, y = data["X"], data["y"]
    loss, params = train_step(read_params(data), X, y, data["lr"])
    print(fmt(loss))
    print(fmt(cross_entropy(forward(params, X)["z2"], y)))
    print_gradients(params)


main()
