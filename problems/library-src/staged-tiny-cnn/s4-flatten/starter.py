# Stage 4 starts from your accepted stage 3 program, which the workspace loads
# here. Keep everything so far and add the two functions below.
import json
import sys


def flatten(maps):
    raise NotImplementedError("flatten")


def locate(q, channels, height, width):
    """Return (c, h, w) of flat position q."""
    raise NotImplementedError("locate")


def main():
    data = json.loads(sys.stdin.read())
    maps = data["maps"]
    print_matrix([flatten(maps)])
    for q in data["queries"]:
        print("%d %d %d" % locate(q, len(maps), len(maps[0]), len(maps[0][0])))


main()
