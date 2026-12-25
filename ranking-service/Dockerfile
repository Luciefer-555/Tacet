# Python is pinned to 3.12 deliberately. The pinned requirements install and
# pass on CPython 3.12; 3.13 is not verified, and the suite's own gotchas are
# recorded against 3.12 (docs/MEMORY.md 47). Do not float this tag.
FROM python:3.12-slim-bookworm
WORKDIR /srv

ENV PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    PIP_NO_CACHE_DIR=1

# Reads the text in a scanned answer (sand_flea.py). English comes with it.
RUN apt-get update && apt-get install -y --no-install-recommends tesseract-ocr && rm -rf /var/lib/apt/lists/*

COPY requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt

COPY . .

# Not root. The service writes nothing but AutoGen's reply cache, which lives
# under a directory this user owns.
RUN useradd --create-home --uid 10001 ranking && chown -R ranking:ranking /srv
USER ranking

EXPOSE 8001
# No --reload: this is production. One worker, because the rate limiter in
# nim_transport.py is per process and a second worker would double the limit.
CMD ["uvicorn", "main:app", "--host", "0.0.0.0", "--port", "8001", "--workers", "1"]
