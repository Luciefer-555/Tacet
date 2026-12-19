def main():
    data = json.loads(sys.stdin.read())
    maps = data["maps"]
    print_matrix([flatten(maps)])
    for q in data["queries"]:
        print("%d %d %d" % locate(q, len(maps), len(maps[0]), len(maps[0][0])))


main()
