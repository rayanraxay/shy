"""Check the packaged Shy desktop protocol without a model, screen, microphone or input task."""
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import threading
import time


def probe(exe, home):
    env = {key: value for key, value in os.environ.items() if key.upper() in {
        'SYSTEMROOT','WINDIR','COMSPEC','PATH','SYSTEMDRIVE','PROCESSOR_ARCHITECTURE','NUMBER_OF_PROCESSORS'}}
    env.update({key:home for key in ('TEMP','TMP','APPDATA','LOCALAPPDATA','OPENSKY_HOME','USERPROFILE','BOB_HOME')})
    env.update(OPENSKY_PROVIDER='bobgemini', OPENSKY_BASE_URL='http://127.0.0.1:1/v1',
               OPENSKY_API_KEY='fixture', OPENSKY_MODEL='fixture', OPENSKY_SHELL_PID=str(os.getpid()),
               SHY_DESKTOP_ONLY='1', PYTHONUTF8='1', PYTHONIOENCODING='utf-8', PYTHONUNBUFFERED='1')
    start = time.monotonic()
    with subprocess.Popen([exe,'engine'], env=env, cwd=exe.parent, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                          stderr=subprocess.DEVNULL, creationflags=subprocess.CREATE_NO_WINDOW) as child:
        timer = threading.Timer(90,child.kill)
        timer.start()
        try:
            for line in child.stdout:
                event = json.loads(line)
                assert event['type'] not in ('recording','level','error'),event['type']
                if event['type'] == 'ready':
                    assert event['voice'] is False and event['listening'] is False
                    elapsed = time.monotonic()-start
                    child.stdin.write(b'{"type":"voice.stop","cancel":true}\n{"type":"hello","id":"probe"}\n')
                    child.stdin.flush()
                if event['type'] == 'reply' and event.get('id') == 'probe':
                    assert not event.get('error')
                    print(f'Worker ready in {elapsed:.2f}s, no audio, hello acknowledged.')
                    break
            else:
                raise RuntimeError('Missing worker handshake.')
            child.stdin.close()
            assert child.wait(10) == 0
        finally:
            timer.cancel()
            if child.poll() is None:
                child.kill()


if __name__ == '__main__':
    with tempfile.TemporaryDirectory() as home:
        probe(Path(sys.argv[1]).resolve(),home)
