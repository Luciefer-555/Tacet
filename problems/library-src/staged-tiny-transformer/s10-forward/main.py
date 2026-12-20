def main():
    data = json.loads(sys.stdin.read())
    for text in data["texts"]:
        probabilities = classify(text, data["model"])
        best = probabilities.index(max(probabilities))
        print(" ".join([data["labels"][best]] + [fmt(p) for p in probabilities]))


main()
