"""Start the ranking service for the local demo, counting its model calls.

The launcher gives this process its whole environment. The service's own
`load_dotenv()` is switched off, so a `.env` file in the repo cannot add to it.
"""
import os
import sys
import urllib.error
import urllib.request
from pathlib import Path

import dotenv
import httpx

MODEL_HOST = "integrate.api.nvidia.com"
SERVICE = Path(__file__).resolve().parents[2] / "ranking-service"


def count_model_calls(allow):
    """Ask `allow()` before each request to the model; refuse the request if it says no.

    Counted where a request leaves for the network, so each retry counts too.
    """
    send = httpx.HTTPTransport.handle_request

    def metered(transport, request):
        if request.url.host == MODEL_HOST and not allow():
            raise RuntimeError("The local demo spend cap is reached.")
        return send(transport, request)

    httpx.HTTPTransport.handle_request = metered


def ask_meter(url):
    try:
        with urllib.request.urlopen(urllib.request.Request(url, data=b"", method="POST"), timeout=5):
            return True
    except (urllib.error.URLError, OSError):
        return False


def main():
    if os.environ.get("NODE_ENV") == "production":
        sys.exit("The local demo does not run when NODE_ENV is production.")
    meter = os.environ["DEMO_METER_URL"]
    port = int(os.environ["DEMO_RANKING_PORT"])

    dotenv.load_dotenv = lambda *args, **kwargs: False
    count_model_calls(lambda: ask_meter(meter))
    sys.path.insert(0, str(SERVICE))

    import uvicorn

    uvicorn.run("main:app", host="127.0.0.1", port=port)


if __name__ == "__main__":
    main()
