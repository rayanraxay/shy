"""Stage Shy's input helper and frozen controls hook. Requires CPython 3.13 and PyInstaller 6.

Usage: python build/windows-precision.py path/to/opensky-engine.exe empty-output-directory
Only use the trusted unsigned Shy build, which already contains shy_rth_controls.
The runtime's _internal directory stays unchanged.
"""
import marshal
import os
from pathlib import Path
import struct
import subprocess
import sys
import zlib

from PyInstaller.archive.readers import CArchiveReader
from PyInstaller.archive.writers import CArchiveWriter


def stage_engine(source, hook, output):
    archive = CArchiveReader(str(source))
    data = source.read_bytes()
    key = "shy_rth_controls"
    start, end = archive._start_offset, archive._end_offset
    cookie = struct.unpack(archive._COOKIE_FORMAT, data[end-archive._COOKIE_LENGTH:end])
    magic, _, toc_offset, _, version, library = cookie
    if version != 313 or sys.version_info[:2] != (3,13) or end != len(data):
        raise ValueError("Expected an unsigned CPython 3.13 Shy bundle and matching interpreter.")
    if archive.toc[key][-1] != "s" or marshal.loads(archive.extract(key)).co_name != "<module>":
        raise ValueError("Missing Shy controls hook.")
    # Keep every other entry (including PYZ and the launcher) byte-for-byte identical.
    entries = [(0,0,0,0,"o",option) for option in archive.options]
    body = bytearray()
    for name, (offset, length, size, compressed, kind) in archive.toc.items():
        if name == key:
            code = compile(hook.read_bytes(), "shy_rth_controls.py", "exec")
            raw = marshal.dumps(code)
            block = zlib.compress(raw, 9)
            size, compressed = len(raw), 1
        else:
            if offset+length > toc_offset:
                raise ValueError("Invalid bundled entry.")
            block = data[start+offset:start+offset+length]
        entries.append((len(body),len(block),size,compressed,kind,name))
        body.extend(block)
    toc = CArchiveWriter._serialize_toc(entries)
    size = len(body)+len(toc)+archive._COOKIE_LENGTH
    footer = struct.pack(archive._COOKIE_FORMAT,magic,size,len(body),len(toc),version,library)
    output.write_bytes(data[:start] + body + toc + footer)
    staged = CArchiveReader(str(output))
    if staged.options != archive.options or marshal.loads(staged.extract(key)) != code:
        raise ValueError("Staged hook did not round-trip.")
    for name in archive.toc:
        if name != key and archive.extract(name) != staged.extract(name):
            raise ValueError("Unexpected runtime change: " + name)


def main():
    source, out = map(Path,sys.argv[1:])
    out.mkdir(parents=True,exist_ok=True)
    if any(out.iterdir()):
        raise ValueError("Stage in an empty directory, never in a running install.")
    app = Path(__file__).resolve().parents[1] / "app"
    fw = Path(os.environ["WINDIR"]) / "Microsoft.NET/Framework64/v4.0.30319"
    refs = ["/reference:"+str(fw/"WPF"/(name+".dll")) for name in ("WindowsBase","UIAutomationClient","UIAutomationTypes")]
    helper = out.resolve()/"desktop-input.exe"
    subprocess.run([fw/"csc.exe","/nologo","/target:winexe","/optimize+","/out:"+str(helper),
                    *refs,app/"electron/desktop-input.cs"], check=True)
    subprocess.run([helper,"--check"],check=True)
    stage_engine(source,app/"opensky-engine/shy-controls.py",out/"opensky-engine.exe")
    print("Verified the staged helper, frozen controls and unchanged runtime entries.")


if __name__ == "__main__":
    main()
