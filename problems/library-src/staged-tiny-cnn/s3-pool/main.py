def main():
    data = json.loads(sys.stdin.read())
    out = pool2d(data["x"], data["size"], data["stride"], data["mode"])
    print("%d %d" % (len(out), len(out[0])))
    print_matrix(out)


main()
