def sequence_outputs(Wy, by, states):
    return [[v + c for v, c in zip(matvec(Wy, h), by)] for h in states]


def sequence_loss(outputs, targets):
    count = len(outputs) * len(outputs[0])
    return sum((o - t) ** 2 for o_row, t_row in zip(outputs, targets) for o, t in zip(o_row, t_row)) / count
