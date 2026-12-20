def main():
    data = json.loads(sys.stdin.read())
    for text in data["texts"]:
        print(json.dumps(tokenize(text)))


main()
