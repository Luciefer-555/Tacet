import random

POOL = ["jumped", "jumping", "cats", "quickly", "classes", "ponies", "glass", "status", "analysis",
        "running", "hopped", "falling", "buzzing", "sing", "feed", "bed", "string", "bring", "Played",
        "dogs", "boxes", "caresses", "flies", "stopped", "hissing", "really", "fly", "is", "Rationally",
        "walked", "talking", "spelled", "kissed", "dresses", "planning", "skies", "tries", "warmly"]


def cases():
    rng = random.Random(1111)
    return [
        {"input": {"words": ["jumped", "jumping", "cats", "quickly"]}, "hidden": False},
        {"input": {"words": ["classes", "ponies", "glass", "walked"]}, "hidden": False},
        {"input": {"words": ["sing", "feed", "string", "bring"]}, "hidden": True, "tags": ["edge"]},
        {"input": {"words": ["running", "hopped", "falling", "buzzing", "hissing", "planning"]}, "hidden": True, "tags": ["edge"]},
        {"input": {"words": ["is", "bed", "fly", "Cats", "STATUS"]}, "hidden": True, "tags": ["edge"]},
        {"input": {"words": ["caresses", "flies", "dresses", "Rationally", "skies", "kissed"]}, "hidden": True},
        {"input": {"words": [rng.choice(POOL) for _ in range(2200)]}, "hidden": True, "tags": ["large"]},
    ]
