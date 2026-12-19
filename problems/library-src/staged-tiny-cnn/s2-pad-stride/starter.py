# Stage 2 starts from your accepted stage 1 program, which the workspace loads
# here. Keep conv2d_valid() and add conv2d() below it.
import json
import sys


def conv2d(image, kernel, pad, stride):
    raise NotImplementedError("conv2d")


def main():
    data = json.loads(sys.stdin.read())
    out = conv2d(data["image"], data["kernel"], data["pad"], data["stride"])
    print("%d %d" % (len(out), len(out[0])))
    print_matrix(out)


main()
