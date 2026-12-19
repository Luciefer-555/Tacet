def main():
    data = json.loads(sys.stdin.read())
    print_matrix(conv2d_valid(data["image"], data["kernel"]))


main()
