"""Checks the web side without loading the big model:  python -m pytest tests"""
import io
import struct
import zlib

import pytest
from fastapi.testclient import TestClient
from PIL import Image

from loriii.server import build


class Fake:
    def cut(self, im):
        return Image.new("L", im.size, 200)


def png(size=(64, 48), mode="RGB", fmt="PNG"):
    f = io.BytesIO()
    Image.new(mode, size, 90).save(f, fmt)
    return f.getvalue()


@pytest.fixture
def web():
    return TestClient(build(lambda: Fake(), per_minute=3, per_day=5))


def test_mask_and_render(web):
    r = web.post("/v1/cut", content=png())
    assert r.status_code == 200 and Image.open(io.BytesIO(r.content)).mode == "L"
    r = web.post("/v1/cut?out=render", content=png(fmt="JPEG"))
    im = Image.open(io.BytesIO(r.content))
    assert im.mode == "RGBA" and im.size == (64, 48) and im.getpixel((5, 5))[3] == 200


def test_bad_input(web):
    assert web.post("/v1/cut", content=b"hello").status_code == 415
    assert web.post("/v1/cut", content=b"").status_code == 415
    assert web.post("/v1/cut", content=png((8, 8))).status_code == 415
    assert web.post("/v1/cut", content=b"<svg xmlns='http://www.w3.org/2000/svg'/>").status_code == 415
    assert web.post("/v1/cut?out=x", content=png()).status_code == 400
    assert web.post("/v1/cut", content=b"0" * 12_000_001).status_code == 413
    assert web.post("/v1/cut", content=(b"0" * 1_000_000 for _ in range(13))).status_code == 413


def test_tiny_file_with_huge_picture(web):
    chunk = lambda t, d: struct.pack(">I", len(d)) + t + d + struct.pack(">I", zlib.crc32(t + d))
    bomb = b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", 60000, 60000, 8, 2, 0, 0, 0)) + chunk(b"IDAT", zlib.compress(b"0" * 1000)) + chunk(b"IEND", b"")
    r = web.post("/v1/cut", content=bomb)
    assert r.status_code == 415 and "too large" in r.json()["detail"]


def test_limits(web):
    ask = lambda ip: web.post("/v1/cut", content=png(), headers={"x-forwarded-for": ip})
    assert [ask("9.9.9.9, 1.1.1.1").status_code for _ in range(4)] == [200, 200, 200, 429]
    assert ask("8.8.8.8, 1.1.1.1").status_code == 429  # a made-up address does not help
    assert ask("2.2.2.2").status_code == 200


def test_only_our_site(web):
    ok = web.post("/v1/cut", content=png(), headers={"Origin": "https://hecker2222.github.io"})
    assert ok.headers["access-control-allow-origin"] == "https://hecker2222.github.io"
    no = web.post("/v1/cut", content=png(), headers={"Origin": "https://example.com"})
    assert "access-control-allow-origin" not in no.headers
