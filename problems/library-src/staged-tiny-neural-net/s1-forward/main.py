def main():
    data = json.loads(sys.stdin.read())
    print_matrix(forward(read_params(data), data["X"])["p"])


main()
