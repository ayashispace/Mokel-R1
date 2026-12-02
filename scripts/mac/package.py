"""Package the signed Node binaries from the official macOS distributions."""
import hashlib
import os
from pathlib import Path
import plistlib
import sys
import tarfile
import urllib.request
import zipfile

ROOT = Path(__file__).resolve().parents[2]
VERSION = "v22.23.5"
ARCHIVES = {
    "arm64": "e7131995759b61a0170b646010d2ad35a5d37b4cb0d471f3e8317eac6f742f3d",
    "x64": "c53383238206b9ae4db23c5d8a63645e2e753bec8ab51a49cc81939aa64e9422",
}
COMPANION_FILES = ("companion.mjs", "execution-store.mjs", "initialization.mjs",
                   "macos.mjs", "powershell.mjs")

def add(z, name, data, executable=False):
    info = zipfile.ZipInfo(name)
    info.create_system = 3
    info.external_attr = (0o100755 if executable else 0o100644) << 16
    info.compress_type = zipfile.ZIP_DEFLATED
    z.writestr(info, data)

def build(output, cache, name, identifier, launcher, resources):
    cache.mkdir(parents=True, exist_ok=True)
    output.parent.mkdir(parents=True, exist_ok=True)
    tmp = output.with_suffix(".partial")
    base = name + ".app/Contents/"
    try:
        with zipfile.ZipFile(tmp, "w") as z:
            add(z, base+"Info.plist", plistlib.dumps(dict(
                CFBundleName=name, CFBundleDisplayName=name, CFBundleIdentifier=identifier,
                CFBundleExecutable="Mokel", CFBundlePackageType="APPL",
                CFBundleVersion="1", CFBundleShortVersionString="1.0", LSMinimumSystemVersion="13.5")))
            add(z, base+"MacOS/Mokel", launcher.read_bytes().replace(b"\r\n", b"\n"), True)
            for arch, checksum in ARCHIVES.items():
                stem = f"node-{VERSION}-darwin-{arch}"
                file = cache/(stem+".tar.gz")
                if not file.exists():
                    urllib.request.urlretrieve(f"https://nodejs.org/dist/{VERSION}/{file.name}", file)
                if hashlib.sha256(file.read_bytes()).hexdigest() != checksum:
                    raise ValueError(f"Invalid checksum for {file.name}")
                with tarfile.open(file) as tar:
                    for entry, destination in (("bin/node","node-"+arch),("LICENSE","NODE-LICENSE-"+arch)):
                        add(z,base+"Resources/"+destination,tar.extractfile(stem+"/"+entry).read(),entry=="bin/node")
            for relative, file in resources:
                add(z, base+"Resources/"+relative, file.read_bytes())
        os.replace(tmp, output)
    finally:
        tmp.unlink(missing_ok=True)

if __name__ == "__main__":
    build(Path(sys.argv[1]), Path(sys.argv[2]), "Mokel R1 Companion",
          "com.ayashispace.mokel.companion", ROOT/"scripts/mac/companion-launcher",
          [(name, ROOT/"companion"/name) for name in COMPANION_FILES]+
          [("companion-ui.mjs",ROOT/"scripts/mac/companion-ui.mjs")])
