"""Runs LoRIII Cut on this computer:  python run_local.py   then open http://127.0.0.1:8000/docs"""
import uvicorn

from loriii.cutter import Cutter
from loriii.server import build
from loriii.weights import fetch

if __name__ == "__main__":
    cutter = Cutter(fetch())
    uvicorn.run(build(lambda: cutter), host="127.0.0.1", port=8000)
