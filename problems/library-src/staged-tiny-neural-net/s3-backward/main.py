def main():
    data = json.loads(sys.stdin.read())
    params = read_params(data)
    cache = forward(params, data["X"])
    print_gradients(backward(params, data["X"], data["y"], cache))


main()
