"""Exercise the packaged application only in a disposable GitHub-hosted runner."""
import json
import os
from pathlib import Path
import socket
import subprocess
import sys
import tempfile
import time
import urllib.request
import uuid

if os.getenv('GITHUB_ACTIONS') != 'true' or os.getenv('RUNNER_ENVIRONMENT') != 'github-hosted':
    raise SystemExit('Run this check only on an isolated GitHub-hosted runner.')

with socket.socket() as sock:
    sock.bind(('127.0.0.1',0))
    port = sock.getsockname()[1]
base = f'http://127.0.0.1:{port}/'


def check():
    with urllib.request.urlopen(base,timeout=4) as page:
        assert b'window.shyFace' in page.read()
    with urllib.request.urlopen(base+'stream',timeout=25) as events:
        for expected in ['Created', 'already exists']:
            command = json.dumps({'text':f'Create a folder named {folder.name} in home'}).encode()
            with urllib.request.urlopen(base+'chat',command,timeout=5) as reply:
                assert reply.status == 202
            answer = ''
            for line in events:
                if not line.startswith(b'data: '):
                    continue
                message = json.loads(line[6:]).get('reply',{})
                answer += message.get('text','')
                if message.get('done'):
                    break
            assert expected in answer,answer
            assert folder.is_dir()
            print('Verified:',answer)


folder = Path.home() / ('ShySmoke' + uuid.uuid4().hex)
with tempfile.TemporaryDirectory() as data:
    config = Path(data) / 'opensky'
    config.mkdir()
    (config / 'config.json').write_text('{"shy_allow_all":true}')
    env = dict(os.environ,BOB_HOME=data,BOB_PORT=str(port))
    process = subprocess.Popen([sys.argv[1],'--settings'],env=env)
    try:
        for _ in range(100):
            if process.poll() is not None:
                raise RuntimeError('Shy exited during startup')
            try:
                with urllib.request.urlopen(base+'voice-config',timeout=1) as res:
                    assert 'enabled' in json.load(res)
                break
            except OSError:
                time.sleep(.25)
        check()
    finally:
        if process.poll() is None:
            process.terminate()
            process.wait(timeout=10)
        if folder.is_dir():
            folder.rmdir()
        log = Path(data) / 'app.log'
        if log.exists():
            print(log.read_text()[-1500:])
