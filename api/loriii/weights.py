"""Fetches the model weights once and checks that each file is the right one."""
import hashlib
import os
import urllib.request

BASE = "https://github.com/ZhengPeng7/BiRefNet/releases/download/v1/"
MODELS = {
    "general": ("BiRefNet-general-epoch_244.pth", "11341a6a1c12646627e8d28da025bfec8aad027929d377cbe8fd4759636cc77c"),
    "dynamic": ("BiRefNet_dynamic-general-epoch_174.pth", "f1e6fb2a457b1852303358ccdf02d6ab8a86875396df3b74fb2ca0134d541fb5"),
    "high": ("BiRefNet_HR-general-epoch_130.pth", "50f902ed84f0f1ec956e7edd20120332c01bfbc8df197118380919b112cb105e"),
    # For black and white line art: anime-segmentation by SkyTNT (Apache 2.0), as published with rembg.
    "drawn": ("https://github.com/danielgatis/rembg/releases/download/v0.0.0/isnet-anime.onnx", "f15622d853e8260172812b657053460e20806f04b9e05147d49af7bed31a6e99"),
}


def fetch(folder="weights"):
    """Returns {name: path}. Downloads what is missing, about 2 GB in total."""
    os.makedirs(folder, exist_ok=True)
    paths = {}
    for name, (file, sha) in MODELS.items():
        path = paths[name] = os.path.join(folder, name + (".onnx" if file.endswith(".onnx") else ".pth"))
        if os.path.exists(path):
            continue
        part, seen = path + ".part", hashlib.sha256()
        with urllib.request.urlopen(file if file.startswith("https:") else BASE + file) as src, open(part, "wb") as out:
            while block := src.read(1 << 20):
                out.write(block)
                seen.update(block)
        if seen.hexdigest() != sha:
            os.remove(part)
            raise RuntimeError(f"The downloaded model {name} is not the expected file")
        os.replace(part, path)
    return paths
