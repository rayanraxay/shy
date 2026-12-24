"""Build Shy's macOS disk image on a Mac or its Debian package on any host."""
import hashlib
import io
import json
import os
from pathlib import Path
import plistlib
import shutil
import stat
import subprocess
import sys
import tarfile
import tempfile
import urllib.request
import zipfile

ROOT = Path(__file__).resolve().parents[1]
APP = ROOT / 'app'
OUT = ROOT / 'dist'
VERSION = json.loads((APP / 'package.json').read_text(encoding='utf8'))['version']
ELECTRON = '45.1.0'
DIGESTS = {
    'darwin-arm64': '002b71efcf90e247317d3da486f2d4e51860e9c2889d49f33e229ab2268b0f3b',
    'darwin-x64': 'b4667d820149e33a6f016d103de0fcf5d6f05b8297a204232a0d970c00b163a5',
    'linux-x64': '9dafab2c57ce209f8f716f8f3e4fddd8ffe0820e2455bfbbfc00b0fc13e03a3b',
}


def runtime(platform):
    cache = Path(os.environ.get('SHY_CACHE', OUT / 'cache'))
    cache.mkdir(parents=True, exist_ok=True)
    archive = cache / f'electron-v{ELECTRON}-{platform}.zip'
    if not archive.exists():
        url = f'https://github.com/electron/electron/releases/download/v{ELECTRON}/{archive.name}'
        urllib.request.urlretrieve(url, archive)
    if hashlib.sha256(archive.read_bytes()).hexdigest() != DIGESTS[platform]:
        raise ValueError(f'Unexpected Electron digest: {archive}')
    return archive


def payload():
    if not (APP / 'node_modules/@anthropic-ai/sdk/package.json').is_file():
        raise RuntimeError('Run npm ci --prefix app --omit=dev --ignore-scripts first')
    yield from (APP / name for name in ('package.json', 'config.json', 'LICENSE'))
    for folder in ('electron', 'server', 'assets', 'island', 'node_modules'):
        for file in sorted((APP / folder).rglob('*')):
            if file.is_symlink() or not file.is_file() or any(p.startswith('.') for p in file.relative_to(APP).parts):
                continue
            if file.suffix.lower() not in {'.log', '.tmp', '.bak', '.exe', '.dll', '.node'}:
                yield file


def metadata(data):
    settings = plistlib.loads(data)
    settings.update(CFBundleName='Shy', CFBundleDisplayName='Shy', CFBundleExecutable='Shy', CFBundleIdentifier='rayanraxay.Shy',
                    CFBundleShortVersionString=VERSION, CFBundleVersion=VERSION,
                    NSMicrophoneUsageDescription='Shy listens when you turn on voice input.',
                    NSCameraUsageDescription='Shy uses the camera for the optional meeting check.')
    return plistlib.dumps(settings)


def mac(arch, temp):
    archive = runtime('darwin-' + arch)
    stage = temp / 'image'
    stage.mkdir()
    subprocess.run(['ditto', '-x', '-k', archive, temp], check=True)
    app = stage / 'Shy.app'
    (temp / 'Electron.app').rename(app)
    info = app / 'Contents/Info.plist'
    info.write_bytes(metadata(info.read_bytes()))
    # Electron uses the executable's basename to distinguish a packaged app from development.
    (app / 'Contents/MacOS/Electron').rename(app / 'Contents/MacOS/Shy')
    for helper in list((app / 'Contents/Frameworks').glob('Electron Helper*.app')):
        old = helper.stem
        name = old.replace('Electron', 'Shy', 1)
        binary = helper / 'Contents/MacOS' / old
        binary.rename(binary.with_name(name))
        plist = helper / 'Contents/Info.plist'
        props = plistlib.loads(plist.read_bytes())
        props.update(CFBundleName=name, CFBundleExecutable=name, CFBundleDisplayName=name,
                     CFBundleIdentifier='rayanraxay.Shy.helper' + name.split('Helper')[1].strip(' ()'))
        plist.write_bytes(plistlib.dumps(props))
        helper.rename(helper.with_name(name + '.app'))
    resources = app / 'Contents/Resources'
    (resources / 'default_app.asar').unlink(missing_ok=True)
    for name in ('LICENSE','LICENSES.chromium.html'):
        shutil.copyfile(temp / name, resources / name)
    for file in payload():
        dest = resources / 'app' / file.relative_to(APP)
        dest.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(file, dest)
    icons = temp / 'Shy.iconset'
    icons.mkdir()
    for n in (16,32,128,256,512):
        for scale in (1,2):
            name = f'icon_{n}x{n}' + ('@2x' if scale == 2 else '') + '.png'
            subprocess.run(['sips','-Z',str(n*scale),APP/'assets/icon/shy-dark.png','--out',icons/name],check=True)
    subprocess.run(['iconutil','-c','icns',icons,'-o',resources/'electron.icns'],check=True)
    helper = app / 'Contents/Helpers/ShyInput'
    helper.parent.mkdir(exist_ok=True)
    triple = ('arm64' if arch == 'arm64' else 'x86_64') + '-apple-macosx13.0'
    subprocess.run(['xcrun','swiftc','-O','-target',triple,ROOT/'build/ShyInput.swift','-o',helper],check=True)
    subprocess.run(['codesign','--force','--sign','-',helper],check=True)
    subprocess.run(['codesign','--force','--deep','--sign','-',app],check=True)
    subprocess.run(['codesign','--verify','--deep','--strict',app],check=True)
    (stage / 'Applications').symlink_to('/Applications')
    dest = OUT / f'Shy-{VERSION}-mac-{arch}.dmg'
    subprocess.run(['hdiutil','create','-ov','-format','UDZO','-volname','Shy','-srcfolder',stage,dest],check=True)
    subprocess.run(['hdiutil','verify',dest],check=True)
    return dest


def add(tar, name, data, mode=0o644):
    info = tarfile.TarInfo('./' + name)
    info.size, info.mode = len(data), mode
    tar.addfile(info, io.BytesIO(data))


def deb(temp):
    dest = OUT / f'shy_{VERSION}_amd64.deb'
    data = temp / 'data.tar.gz'
    with zipfile.ZipFile(runtime('linux-x64')) as z, tarfile.open(data,'w:gz',compresslevel=5,format=tarfile.GNU_FORMAT) as tar:
        files = list(payload())
        directories = {'usr/bin','usr/share/applications','usr/share/pixmaps'}
        directories.update('opt/shy/' + entry.filename.rpartition('/')[0] for entry in z.infolist())
        directories.update('opt/shy/resources/app/' + file.parent.relative_to(APP).as_posix() for file in files)
        parents = {parent.as_posix() for name in directories for parent in [Path(name),*Path(name).parents]}
        for parent in sorted(parents - {'.'}):
            info = tarfile.TarInfo('./' + parent + '/')
            info.type, info.mode = tarfile.DIRTYPE, 0o755
            tar.addfile(info)
        for entry in z.infolist():
            if entry.is_dir() or entry.filename == 'resources/default_app.asar':
                continue
            name = 'shy' if entry.filename == 'electron' else entry.filename
            info = tarfile.TarInfo('./opt/shy/' + name)
            info.mode = stat.S_IMODE(entry.external_attr >> 16) or 0o644
            if name == 'chrome-sandbox':
                info.mode = 0o4755
            if name == 'shy':
                info.mode = 0o755
            info.size = entry.file_size
            with z.open(entry) as src:
                tar.addfile(info, src)
        for file in files:
            add(tar,'opt/shy/resources/app/' + file.relative_to(APP).as_posix(), file.read_bytes())
        add(tar,'usr/bin/shy',b'#!/bin/sh\nexec /opt/shy/shy "$@"\n',0o755)
        add(tar,'usr/share/applications/shy.desktop',
            b'[Desktop Entry]\nType=Application\nName=Shy\nExec=shy\nIcon=shy\nTerminal=false\nCategories=Utility;\n')
        add(tar,'usr/share/pixmaps/shy.png',(APP / 'assets/icon/shy-dark.png').read_bytes())
    control = io.BytesIO()
    with tarfile.open(fileobj=control,mode='w:gz',format=tarfile.GNU_FORMAT) as tar:
        add(tar,'control',f"""Package: shy
Version: {VERSION}
Architecture: amd64
Section: utils
Priority: optional
Maintainer: rayanraxay <rayanraxay@users.noreply.github.com>
Depends: xdg-utils, xdotool, libasound2t64 | libasound2, libatk1.0-0t64 | libatk1.0-0, libatk-bridge2.0-0t64 | libatk-bridge2.0-0, libc6, libcups2t64 | libcups2, libdbus-1-3, libdrm2, libgbm1, libglib2.0-0t64 | libglib2.0-0, libgtk-3-0t64 | libgtk-3-0, libnspr4, libnss3, libpango-1.0-0, libx11-6, libxcb1, libxcomposite1, libxdamage1, libxext6, libxfixes3, libxkbcommon0, libxrandr2
Recommends: libsecret-1-0
Description: Shy desktop voice assistant
 Open folders, websites and apps. Use X11 for mouse and keyboard tasks.
""".encode())
    with dest.open('wb') as ar:
        ar.write(b'!<arch>\n')
        for name,item in [('debian-binary',b'2.0\n'),('control.tar.gz',control.getvalue()),('data.tar.gz',data)]:
            size = item.stat().st_size if isinstance(item,Path) else len(item)
            ar.write(f"{name + '/':16}{0:<12}{0:<6}{0:<6}{'100644':<8}{size:<10}`\n".encode())
            if isinstance(item,Path):
                with item.open('rb') as src:
                    shutil.copyfileobj(src,ar)
            else:
                ar.write(item)
            if size % 2:
                ar.write(b'\n')
    return dest


if __name__ == '__main__':
    OUT.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(dir=OUT) as work:
        target = sys.argv[1]
        if target not in DIGESTS:
            raise SystemExit('Choose linux-x64, darwin-arm64 or darwin-x64')
        result = deb(Path(work)) if target == 'linux-x64' else mac(target.split('-')[1],Path(work))
        print(hashlib.sha256(result.read_bytes()).hexdigest(),result.name)
