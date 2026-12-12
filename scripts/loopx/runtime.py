"""Explicit, isolated LoopX install, offline diagnostics and readback for macOS."""

import argparse
import hashlib
import json
import os
import shutil
import subprocess
import sys
import tempfile
import uuid
import venv
from pathlib import Path

VERSION = "2.4.2"
WHEEL = "loopx-2.4.2-py3-none-any.whl"
SHA256 = "e9548f3d71e3d2991eb3b8d9760426d3882602bc1ec8eb5602d0054575327fb2"
URL = ("https://files.pythonhosted.org/packages/98/48/"
       "326ecd829a78ec7a99c4384188b40aad33bbf9d891b2382ea488ded7fea3/" + WHEEL)
SCRIPTS = Path(__file__).resolve().parent


def install(root, node, wheel):
    if sys.version_info[:3] != (3, 11, 15):
        sys.exit("請用 Python 3.11.15 安裝。")
    uv = shutil.which("uv")
    if not uv:
        sys.exit("找不到 uv。")
    if root.exists():
        sys.exit("請指定尚不存在的專用目錄，既有安裝可用 doctor 檢查。")
    with tempfile.TemporaryDirectory() as temp:
        env = dict(HOME=temp, TMPDIR=temp, PATH="/usr/bin:/bin")
        version = subprocess.check_output(
            [node, "-p", "process.version + '/' + process.versions.sqlite"], env=env, timeout=5)
        if version.strip() != b"v22.23.3/3.51.3":
            sys.exit("需要 Node 22.23.3 和 SQLite 3.51.3，請用 --node 指定。")
        package = Path(temp) / WHEEL
        if wheel:
            shutil.copyfile(wheel, package)
        else:
            subprocess.run(["/usr/bin/curl", "-qfsS", "--proto", "=https", "--max-time", "120",
                            "--output", package, URL], env=env, check=True)
        if hashlib.sha256(package.read_bytes()).hexdigest() != SHA256:
            sys.exit("LoopX wheel SHA-256 不符，已停止安裝。")
        root.mkdir(parents=True, mode=0o700)
        lib = root / "lib"
        venv.EnvBuilder(symlinks=True, with_pip=False).create(lib)
        subprocess.run([uv, "--no-config", "--offline", "--no-cache", "pip", "install",
                        "--no-index", "--no-deps", "--python", lib / "bin/python", package],
                       env=env, cwd=temp, check=True, timeout=60)
        shutil.copy2(node, lib / "bin/node")
        for name in ("worker.py", "worker.sb", "run"):
            shutil.copy2(SCRIPTS / name, lib / name)
        (lib / "python-prefix").write_text(str(Path(sys.base_prefix).resolve()) + "\n")
        (root / "state").mkdir(mode=0o700)


def invoke(root, state, *args):
    output = subprocess.check_output([root / "lib/run", *args], cwd=state,
                                     env={"PATH": "/usr/bin:/bin"}, timeout=30)
    if args[0] == "inspect":
        return json.loads(output)


def doctor(root):
    with tempfile.TemporaryDirectory(dir=root / "state") as state:
        job = str(uuid.uuid4())
        digest = hashlib.sha256(job.encode()).hexdigest()
        invoke(root, state, "claim", job)
        active = invoke(root, state, "inspect", job)
        if not active["active"] or active["note"] != "running":
            sys.exit("LoopX 未取得工作租約。")
        invoke(root, state, "finish", job, "succeeded", digest)
        done = invoke(root, state, "inspect", job)
        if (done["todo_id"] != active["todo_id"] or done["active"] or not done["receipt"]
                or done["status"] != "done" or done["note"] != "succeeded"
                or done["evidence"] != "sha256:" + digest):
            sys.exit("LoopX 結案證據驗證失敗。")
        print(json.dumps(done))
    print(f"LoopX {VERSION} / Python 3.11.15 / Node 22.23.3 / SQLite 3.51.3 驗證通過。")


def main():
    os.umask(0o077)
    parser = argparse.ArgumentParser()
    parser.add_argument("action", choices=["install", "doctor", "inspect"])
    parser.add_argument("--dir", required=True, type=Path)
    parser.add_argument("--node", type=Path,
                        default=Path.home() / ".nvm/versions/node/v22.23.3/bin/node")
    parser.add_argument("--wheel", type=Path)
    parser.add_argument("--job", type=uuid.UUID)
    args = parser.parse_args()
    root = args.dir.resolve()
    if args.action == "install":
        install(root, args.node.resolve(), args.wheel)
        doctor(root)
        (root / "version").write_text(VERSION + "\n")
        print("CREATORHUB_LOOPX_DIR=" + str(root))
    elif args.action == "doctor":
        doctor(root)
    else:
        home = os.getenv("CREATORHUB_HOME")
        if not home or not args.job:
            parser.error("inspect 需要 CREATORHUB_HOME 和 --job")
        key = hashlib.sha256(str(Path(home).resolve()).encode()).hexdigest()
        print(json.dumps(invoke(root, root / "state" / key, "inspect", str(args.job))))


if __name__ == "__main__":
    main()
