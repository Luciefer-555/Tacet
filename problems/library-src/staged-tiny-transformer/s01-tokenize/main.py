def main():
    data = json.loads(sys.stdin.read())
    for text in data["texts"]:
        print(json.dumps(tokenize(text)))
        print(" ".join(str(i) for i in encode(text, data["vocab"], data["max_len"])))


main()
