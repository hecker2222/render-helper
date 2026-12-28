"""Fetches the model weights once and checks that the file is the right one."""
import hashlib
import os
import urllib.request

URL = "https://github.com/ZhengPeng7/BiRefNet/releases/download/v1/BiRefNet-general-epoch_244.pth"
SHA256 = "11341a6a1c12646627e8d28da025bfec8aad027929d377cbe8fd4759636cc77c"


def fetch(folder="weights"):
    path = os.path.join(folder, "birefnet-general.pth")
    if os.path.exists(path):
        return path
    os.makedirs(folder, exist_ok=True)
    part, seen = path + ".part", hashlib.sha256()
    with urllib.request.urlopen(URL) as src, open(part, "wb") as out:
        while block := src.read(1 << 20):
            out.write(block)
            seen.update(block)
    if seen.hexdigest() != SHA256:
        os.remove(part)
        raise RuntimeError("The downloaded model is not the expected file")
    os.replace(part, path)
    return path
