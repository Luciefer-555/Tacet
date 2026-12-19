import random


def records(rng, n, null_rate):
    rows = []
    for _ in range(n):
        row = {"age": rng.randint(18, 70), "income": rng.randint(15000, 150000), "tenure": round(rng.uniform(0, 30), 1)}
        for key in list(row):
            roll = rng.random()
            if roll < null_rate / 2:
                row[key] = None
            elif roll < null_rate:
                del row[key]
        rows.append(row)
    return rows


def cases():
    rng = random.Random(909)
    same = [{"age": 20, "income": 30000}, {"age": 40, "income": 50000}]
    return [
        {"input": {"columns": ["age", "income"], "train": same, "test": same}, "hidden": False},
        {"input": {"columns": ["x"], "train": [{"x": 1}, {"x": 2}, {"x": 3}], "test": [{"x": 1}, {"x": 2}, {"x": 3}]}, "hidden": False},
        {"input": {"columns": ["age", "income"], "train": same, "test": [{"age": 60, "income": 90000}]}, "hidden": True},
        {"input": {"columns": ["x", "y"], "train": [{"x": 1, "y": None}, {"x": None, "y": 4}, {"y": 6}], "test": [{"x": 5}, {}]}, "hidden": True, "tags": ["edge"]},
        {"input": {"columns": ["flat"], "train": [{"flat": 7}, {"flat": 7}], "test": [{"flat": 100}, {"flat": None}]}, "hidden": True, "tags": ["edge"]},
        {"input": {"columns": ["x"], "train": [{"x": 2.5}], "test": []}, "hidden": True, "tags": ["edge"]},
        {"input": {"columns": ["age", "income", "tenure"], "train": records(rng, 150, 0.1), "test": records(rng, 120, 0.1)}, "hidden": True, "tags": ["large"]},
    ]
