"""Install only the locked macOS arm64 wheels and model files."""

import argparse
import hashlib
import json
import os
from pathlib import Path
import platform
import subprocess
import sys
import venv

ROOT = Path.home() / ".local/share/qiu-creator-memory-v2"
HERE = Path(__file__).resolve().parent
SPEC = json.loads((HERE / "runtime.lock.json").read_bytes())
PYTHON = ROOT / "venv/bin/python"


def verify(path, item):
    if path.stat().st_size != item["bytes"]:
        sys.exit(f"{path.name} 大小不符")
    with path.open("rb") as src:
        if hashlib.file_digest(src, "sha256").hexdigest() != item["sha256"]:
            sys.exit(f"{path.name} SHA-256 不符")


def assets():
    for name, item in SPEC["wheels"].items():
        yield ROOT / "wheels" / name, item["url"], item
    for role in ("encoder", "generator"):
        model = SPEC[role]
        base = f"https://huggingface.co/{model['id']}/resolve/{model['revision']}"
        for name, item in model["files"].items():
            yield ROOT / role / name, f"{base}/{name}", item


def fetch(path, url, item):
    path.parent.mkdir(parents=True, exist_ok=True)
    partial = path.with_name(path.name + ".part")
    if not partial.exists() or partial.stat().st_size < item["bytes"]:
        print(f"下載 {path.parent.name}/{path.name}", flush=True)
        subprocess.run([
            "/usr/bin/curl", "-q", "-fsSL", "--proto", "=https",
            "--connect-timeout", "20", "--speed-limit", "1024", "--speed-time", "60",
            "--max-filesize", str(item["bytes"]), "--continue-at", "-",
            "--output", str(partial), url,
        ], check=True)
    verify(partial, item)
    partial.replace(path)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--download", action="store_true", help="允許下載缺少的指定檔案")
    args = parser.parse_args()
    if (sys.version_info[:2] != (3, 11) or platform.machine() != "arm64"
            or sys.platform != "darwin" or int(platform.mac_ver()[0].split(".")[0]) < 26):
        sys.exit("需要 Apple Silicon、macOS 26 以上及 Python 3.11")
    os.umask(0o077)
    for path, url, item in assets():
        if path.exists():
            verify(path, item)
        elif args.download:
            fetch(path, url, item)
        else:
            sys.exit(f"缺少 {path}，離線安裝中止")

    if not PYTHON.exists():
        venv.create(ROOT / "venv", with_pip=True, symlinks=True)
    wheels = [str(ROOT / "wheels" / name) for name in SPEC["wheels"]]
    pip = [PYTHON, "-I", "-m", "pip", "--isolated", "--disable-pip-version-check"]
    os.environ["PIP_CONFIG_FILE"] = os.devnull
    subprocess.run([*pip, "install", "--no-index", "--no-deps", "--no-cache-dir",
                    "--no-compile", *wheels], check=True)
    subprocess.run([*pip, "check"], check=True)
    data = subprocess.check_output([PYTHON, "-I", "-B", HERE / "worker.py", "--manifest"])
    target = ROOT / "manifest.json"
    temp = target.with_suffix(".tmp")
    temp.write_bytes(data)
    temp.replace(target)
    print(target)


if __name__ == "__main__":
    main()
