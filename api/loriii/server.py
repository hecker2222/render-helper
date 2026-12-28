"""The web side of LoRIII Cut.

POST /v1/cut   body: the picture itself (PNG, JPEG or WebP)
               ?out=mask   (default) a black and white PNG, white is the character
               ?out=render a transparent PNG
GET  /health   {"ok": true}
"""
import io
import time
from collections import defaultdict, deque

import numpy as np
from fastapi import FastAPI, HTTPException, Request
from fastapi.concurrency import run_in_threadpool
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import Response
from PIL import Image

from . import __version__
from .cutter import BadPicture, read
from .fuse import own_color

MAX_BYTES = 12_000_000
SITES = ["https://hecker2222.github.io"]


def visitor(request):
    # The last address in this header is the one the host itself saw. Earlier ones can be made up by the sender.
    return (request.headers.get("x-forwarded-for", "").split(",")[-1].strip()) or (request.client.host if request.client else "?")


def build(get_cutter, sites=SITES, per_minute=6, per_day=60, everyone_per_day=1500):
    app = FastAPI(title="LoRIII Cut", version=__version__, docs_url="/docs", redoc_url=None)
    app.add_middleware(CORSMiddleware, allow_origins=sites, allow_origin_regex=r"http://(localhost|127\.0\.0\.1)(:\d+)?", allow_methods=["GET", "POST"], allow_headers=["Content-Type"], expose_headers=["X-LoRIII-Seconds", "Retry-After"], max_age=86400)
    seen, total = defaultdict(deque), deque()

    def allow(who):
        now = time.time()
        for q in (seen[who], total):
            while q and q[0] < now - 86400:
                q.popleft()
        mine = seen[who]
        if len(mine) >= per_minute and mine[-per_minute] > now - 60:
            wait = int(mine[-per_minute] + 61 - now)
            raise HTTPException(429, "Too many pictures at once. Try again in a minute.", {"Retry-After": str(wait)})
        if len(mine) >= per_day:
            raise HTTPException(429, "You have used today's cuts. Try again tomorrow.", {"Retry-After": "3600"})
        if len(total) >= everyone_per_day:
            raise HTTPException(503, "LoRIII Cut has reached its limit for today.", {"Retry-After": "3600"})
        mine.append(now)
        total.append(now)
        if len(seen) > 5000:
            for k in [k for k, q in seen.items() if not q or q[-1] < now - 86400]:
                del seen[k]

    @app.get("/")
    def home():
        return {"name": "LoRIII Cut", "version": __version__, "use": "POST a picture to /v1/cut"}

    @app.get("/health")
    def health():
        return {"ok": True}

    @app.post("/v1/cut")
    async def cut(request: Request, out: str = "mask"):
        if out not in ("mask", "render"):
            raise HTTPException(400, "out must be mask or render")
        size = request.headers.get("content-length", "")
        if size.isdigit() and int(size) > MAX_BYTES:
            raise HTTPException(413, "The file is too large. The limit is 12 MB.")
        data = bytearray()
        async for part in request.stream():
            data += part
            if len(data) > MAX_BYTES:
                raise HTTPException(413, "The file is too large. The limit is 12 MB.")
        try:
            im = await run_in_threadpool(read, bytes(data))
        except BadPicture as e:
            raise HTTPException(415, str(e)) from None
        allow(visitor(request))
        start = time.time()

        def work():
            mask = get_cutter().cut(im)
            result = mask
            if out == "render":
                m = np.asarray(mask)
                result = Image.fromarray(np.dstack([own_color(np.asarray(im), m / 255.0), m]))
            f = io.BytesIO()
            result.save(f, "PNG", compress_level=4)
            return f.getvalue()

        png = await run_in_threadpool(work)
        return Response(png, media_type="image/png", headers={"X-LoRIII-Seconds": f"{time.time() - start:.2f}", "Cache-Control": "no-store"})

    return app
