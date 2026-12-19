def main():
    data = json.loads(sys.stdin.read())
    cache = forward(read_params(data), data["X"])
    print(fmt(cross_entropy(cache["z2"], data["y"])))


main()
