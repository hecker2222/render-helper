"""Puts LoRIII Cut on Modal:  modal deploy modal_app.py

One graphics card at most, and it switches off after a minute without work, so the free monthly credit lasts.
"""
import modal


def download():
    from loriii.weights import fetch

    fetch("/weights")


image = (
    modal.Image.debian_slim(python_version="3.12")
    .pip_install("torch==2.8.0", "torchvision==0.23.0", "timm==1.0.32", "numpy>=2,<3", "pillow>=11,<14", "opencv-python-headless>=4.10,<6", "fastapi>=0.115,<1", "onnxruntime>=1.20,<2")
    .add_local_python_source("loriii", copy=True)
    .run_function(download)
)
app = modal.App("loriii-cut", image=image)


@app.cls(gpu="T4", memory=8192, max_containers=1, scaledown_window=60, timeout=180)
@modal.concurrent(max_inputs=20)
class LoRIIICut:
    @modal.enter()
    def start(self):
        from loriii.cutter import Cutter
        from loriii.weights import fetch

        self.cutter = Cutter(fetch("/weights"))

    @modal.asgi_app(label="loriii-cut")
    def web(self):
        from loriii.server import build

        return build(lambda: self.cutter)
