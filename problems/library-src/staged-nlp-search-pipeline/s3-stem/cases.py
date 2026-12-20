import random

WORDS = ["running", "runs", "jumped", "jumping", "jumps", "sing", "singing", "feed", "feeding", "falling", "buzzing", "hopped",
         "hoping", "classes", "ponies", "glass", "status", "analysis", "quickly", "fly", "flies", "agreed", "bed", "red",
         "stories", "played", "playing", "plays", "happily", "cats", "dogs", "barked", "swimming", "fizzing", "kissed",
         "bus", "sly", "ring", "string", "thing", "need", "speed", "rolling", "stopped", "dropping", "2020s", "don't"]


def cases():
    rng = random.Random(2003)
    return [
        {"input": {"texts": ["Cats jumped over the dogs", "classes of ponies"]}, "hidden": False},
        {"input": {"texts": ["The quick fox jumps quickly"]}, "hidden": False},
        {"input": {"texts": ["Running, hopping and swimming!", "She stopped dropping things"]}, "hidden": True},
        {"input": {"texts": ["sing a song while singing", "feed the bed, need speed"]}, "hidden": True, "tags": ["edge"]},
        {"input": {"texts": ["flies fly; falling, buzzing, fizzing", "agreed, kissed, rolling"]}, "hidden": True, "tags": ["edge"]},
        {"input": {"texts": ["", "a an the", "status analysis glass bus"]}, "hidden": True, "tags": ["edge"]},
        {"input": {"texts": [" ".join(rng.choice(WORDS) for _ in range(rng.randint(3, 18))) for _ in range(90)]}, "hidden": True, "tags": ["large"]},
    ]
