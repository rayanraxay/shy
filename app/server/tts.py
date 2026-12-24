"""Speaks in your cloned voice, locally: Chatterbox Turbo on the Mac's GPU, started by server/voice.ts.

Loads the model and your voice sample once, warms up, then answers one JSON line per sentence:
  stdin:  {"id": 1, "text": "Hey, it's me."}
  stdout: {"ready": true}  then  {"id": 1, "path": "/tmp/bob-tts-....wav"}  or  {"id": 1, "error": "..."}
Usage: tts.py <voice-sample.wav>   (run with HF_HUB_OFFLINE=1: the weights are already cached)
"""
import json
import os
import sys
import tempfile
import uuid

out = sys.stdout
sys.stdout = sys.stderr  # the model prints progress; keep stdout for the protocol


def send(msg):
    out.write(json.dumps(msg) + "\n")
    out.flush()


import torch  # noqa: E402
import torchaudio  # noqa: E402
from chatterbox.tts_turbo import ChatterboxTurboTTS  # noqa: E402

model = ChatterboxTurboTTS.from_pretrained(device="mps" if torch.backends.mps.is_available() else "cpu")
model.prepare_conditionals(sys.argv[1])
model.generate("Warming up.")  # the first generate on MPS is several times slower than the rest
send({"ready": True})

for line in sys.stdin:
    try:
        job = json.loads(line)
    except ValueError:
        continue
    try:
        path = os.path.join(tempfile.gettempdir(), f"bob-tts-{uuid.uuid4().hex}.wav")
        torchaudio.save(path, model.generate(job["text"]).cpu(), model.sr)
        send({"id": job["id"], "path": path})
    except Exception as e:  # one bad sentence shouldn't take the voice down
        send({"id": job.get("id"), "error": str(e)[:200]})
