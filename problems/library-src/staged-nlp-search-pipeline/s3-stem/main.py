def main():
    data = json.loads(sys.stdin.read())
    for text in data["texts"]:
        print(json.dumps([stem(token) for token in tokenize(text)]))


main()
