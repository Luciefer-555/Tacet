# Stage 5 starts from your accepted stage 4 program, which the workspace loads
# here. Keep everything so far and add cnn_forward() below it.
import json
import sys


def cnn_forward(data):
    raise NotImplementedError("cnn_forward")


def main():
    data = json.loads(sys.stdin.read())
    logits = cnn_forward(data)
    print_matrix([logits])
    print("class %d" % max(range(len(logits)), key=lambda k: logits[k]))


main()
