"""Turns a picture into a mask: white is the character, black is background."""
import ctypes
import gc
import io
import threading
import warnings

import cv2
import numpy as np
import torch
from PIL import Image, ImageOps

from . import manga
from .fuse import fuse
from .net import load

MAX_PIXELS = 25_000_000
FORMATS = ("PNG", "JPEG", "WEBP")
MEAN = torch.tensor([0.485, 0.456, 0.406]).view(3, 1, 1)
STD = torch.tensor([0.229, 0.224, 0.225]).view(3, 1, 1)


class BadPicture(ValueError):
    pass


def read(data):
    """Opens an uploaded picture. Checks its size before unpacking it, so a tiny file cannot fill the memory."""
    try:
        with warnings.catch_warnings():
            warnings.simplefilter("ignore", Image.DecompressionBombWarning)
            im = Image.open(io.BytesIO(data), formats=FORMATS)
            if im.width * im.height > MAX_PIXELS:
                raise BadPicture("The picture is too large. The limit is 25 megapixels.")
            if min(im.size) < 16:
                raise BadPicture("The picture is too small.")
            im = ImageOps.exif_transpose(im)
            im.load()
    except BadPicture:
        raise
    except Image.DecompressionBombError:
        raise BadPicture("The picture is too large. The limit is 25 megapixels.") from None
    except Exception:
        raise BadPicture("This is not a PNG, JPEG or WebP picture.") from None
    if im.mode in ("RGBA", "LA", "PA") or "transparency" in im.info:
        im = im.convert("RGBA")
        flat = Image.new("RGBA", im.size, "white")
        flat.alpha_composite(im)
        return flat.convert("RGB")
    return im.convert("RGB")


def tidy():
    """Hands freed memory back to the system, which Python does not do by itself on Linux."""
    gc.collect()
    try:
        ctypes.CDLL("libc.so.6").malloc_trim(0)
    except (OSError, AttributeError):
        pass


class Cutter:
    """Three full-size models look at the picture, then fuse() settles their differences."""

    def __init__(self, weights, device=None):
        self.device = device or ("cuda" if torch.cuda.is_available() else "cpu")
        if self.device == "cuda":
            self.kind = torch.bfloat16 if torch.cuda.is_bf16_supported(including_emulation=False) else torch.float16
        else:
            fast = torch.cpu._is_avx512_bf16_supported() or torch.cpu._is_amx_tile_supported()  # older processors only imitate it, which is slower
            self.kind = torch.bfloat16 if fast else torch.float32
        # A graphics card holds all three. Without one they are loaded in turn, to fit in ordinary memory.
        weights = dict(weights)
        drawn = weights.pop("drawn", None)
        self.drawn = None
        if drawn:
            import onnxruntime

            self.drawn = onnxruntime.InferenceSession(str(drawn), providers=["CPUExecutionProvider"])
        self.weights = weights
        self.nets = {name: load(path).to(self.device) for name, path in weights.items()} if self.device == "cuda" else {}
        self.lock = threading.Lock()

    def look(self, im, name):
        if name == "general":  # trained on squares
            size = (1024, 1024)
        else:  # the others keep the shape of the picture
            k = (1440 if name == "high" else 1024) / (im.width * im.height) ** 0.5
            size = tuple(min(2560, max(256, round(v * k / 32) * 32)) for v in im.size)
        x = torch.from_numpy(np.asarray(im.resize(size, Image.BICUBIC)).copy()).permute(2, 0, 1) / 255.0
        x = ((x - MEAN) / STD)[None].to(self.device)
        with torch.inference_mode(), torch.autocast(self.device, dtype=self.kind if self.kind != torch.float32 else torch.bfloat16, enabled=self.kind != torch.float32):
            net = self.nets.get(name) or load(self.weights[name])
            y = net(x)[0, 0].float()
        del net
        if not self.nets:
            tidy()
        y = torch.nan_to_num(y).clamp(0, 1).cpu().numpy()
        return np.clip(cv2.resize(y, im.size, interpolation=cv2.INTER_CUBIC), 0, 1)

    def cut(self, im, log=None):
        with self.lock:
            art = manga.cut(im, self.drawn) if self.drawn and manga.line_art(im) else None
            first = self.look(im, "general")
            if art is not None:  # on line art the big models are only right when they see the same whole character
                a, b = art > 0.5, first > 0.5
                if (a & b).sum() < 0.8 * max(1, (a | b).sum()):
                    return self.picture(art)
            near = self.closer(im, first)
            if near:  # a small character is cut from close up, so fingers and hair are not lost
                part = im.crop(near)
                masks = [self.look(part, name) for name in self.weights]
                before = first[near[1] : near[3], near[0] : near[2]] > 0.5
                after = np.median(np.stack(masks), 0) > 0.5
                if (before & after).sum() > 0.7 * max(1, (before | after).sum()):
                    out = np.zeros_like(first)
                    out[near[1] : near[3], near[0] : near[2]] = fuse(np.asarray(part), masks, log)
                    return self.picture(out)
            masks = [first] + [self.look(im, name) for name in self.weights if name != "general"]
            return self.picture(fuse(np.asarray(im), masks, log))

    @staticmethod
    def closer(im, mask):
        ys, xs = np.nonzero(mask > 0.4)
        if not len(xs) or max(im.size) <= 700:
            return None
        x0, x1, y0, y1 = xs.min(), xs.max() + 1, ys.min(), ys.max() + 1
        m = int(max(x1 - x0, y1 - y0) * 0.25) + 8
        near = (int(max(0, x0 - m)), int(max(0, y0 - m)), int(min(im.width, x1 + m)), int(min(im.height, y1 + m)))
        w, h = near[2] - near[0], near[3] - near[1]
        return near if w * h < 0.5 * im.width * im.height and min(w, h) >= 64 else None

    @staticmethod
    def picture(mask):
        return Image.fromarray((mask * 255 + 0.5).astype("uint8"))
