"""Turns a picture into a mask: white is the character, black is background."""
import io
import threading
import warnings

import numpy as np
import torch
from PIL import Image, ImageOps

from .net import load

SIDE = 1024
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


class Cutter:
    def __init__(self, weights, device=None):
        self.device = device or ("cuda" if torch.cuda.is_available() else "cpu")
        self.half = self.device == "cuda"
        self.net = load(weights).to(self.device)
        self.lock = threading.Lock()

    def look(self, im):
        x = torch.from_numpy(np.asarray(im.resize((SIDE, SIDE), Image.BICUBIC)).copy()).permute(2, 0, 1) / 255.0
        x = ((x - MEAN) / STD)[None].to(self.device)
        with self.lock, torch.inference_mode(), torch.autocast(self.device, dtype=torch.float16, enabled=self.half):
            y = self.net(x)[0, 0]
        y = Image.fromarray((y.float().cpu().numpy() * 255 + 0.5).astype("uint8"))
        return y.resize(im.size, Image.BICUBIC)

    def cut(self, im):
        mask = self.look(im)
        # A small character gets a second, closer look, so fingers and hair are not lost.
        box = mask.point(lambda v: 255 if v > 100 else 0).getbbox()
        if box:
            w, h = box[2] - box[0], box[3] - box[1]
            m = int(max(w, h) * 0.12) + 8
            near = (max(0, box[0] - m), max(0, box[1] - m), min(im.width, box[2] + m), min(im.height, box[3] + m))
            nw, nh = near[2] - near[0], near[3] - near[1]
            if nw * nh < 0.5 * im.width * im.height and max(im.size) > 700 and min(nw, nh) >= 64:
                close = np.asarray(self.look(im.crop(near))).astype("float32")
                first = np.asarray(mask.crop(near)).astype("float32")
                # Only trusted if it sees the same character as the first look.
                a, b = first > 128, close > 128
                if (a & b).sum() > 0.8 * max(1, (a | b).sum()):
                    out = Image.new("L", im.size, 0)
                    out.paste(Image.fromarray(close.astype("uint8")), near[:2])
                    return out
        return mask
