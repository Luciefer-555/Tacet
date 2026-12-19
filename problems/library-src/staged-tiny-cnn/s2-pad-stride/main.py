def main():
    data = json.loads(sys.stdin.read())
    out = conv2d(data["image"], data["kernel"], data["pad"], data["stride"])
    print("%d %d" % (len(out), len(out[0])))
    print_matrix(out)


main()
