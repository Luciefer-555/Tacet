# Stage 3 starts from your accepted stage 2 program, which the workspace loads
# here. Keep everything so far and add pool2d() below it.
import json
import sys


def pool2d(x, size, stride, mode):
    raise NotImplementedError("pool2d")


def main():
    data = json.loads(sys.stdin.read())
    out = pool2d(data["x"], data["size"], data["stride"], data["mode"])
    print("%d %d" % (len(out), len(out[0])))
    print_matrix(out)


main()
