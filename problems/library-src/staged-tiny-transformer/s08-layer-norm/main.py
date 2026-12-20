def main():
    data = json.loads(sys.stdin.read())
    print_matrix(add_and_norm(data["X"], data["sub"], data["gamma"], data["beta"]))


main()
