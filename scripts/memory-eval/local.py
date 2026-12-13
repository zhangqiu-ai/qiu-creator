"""One disposable Hindsight instance. Only the synthetic runner talks to it."""

import hashlib
import json
import os
from pathlib import Path
import signal
import socket
import subprocess
import sys
import tempfile
import threading
import time
from http.client import HTTPConnection, HTTPException

import psutil
from pg0 import Pg0

venv = Path(sys.prefix)
model = venv / "model"
graph = model / "model_quantized.onnx"
if hashlib.sha256(graph.read_bytes()).hexdigest() != "15b717c382bcb518ba457b93ea6850ede7f4f1cd8937454aa06972366cd19bcc":
    raise ValueError("Expected Xenova/bge-small-zh-v1.5 at 75c43b0")

# pg0 may detach from the API, so account for both process trees.
def postgres(home):
    for file in Path(home).glob(".pg0/instances/*/data/postmaster.pid"):
        try:
            process = psutil.Process(int(file.read_text().splitlines()[0]))
            if Path(process.exe()).is_relative_to(Path(home).resolve()):
                return process
        except (FileNotFoundError, ValueError, IndexError, psutil.NoSuchProcess):
            continue


def sample(home, done, stats):
    supervisor = psutil.Process()
    baseline = supervisor.cpu_times()
    cpu = {}
    pg = None
    while not done.wait(0.1):
        try:
            if pg is None:
                pg = postgres(home)
            processes = {supervisor, *supervisor.children(recursive=True)}
            if pg and pg.is_running():
                processes.update([pg, *pg.children(recursive=True)])
            rss = 0
            for process in processes:
                try:
                    rss += process.memory_info().rss
                    times = process.cpu_times()
                    cpu[process.pid] = times.user + times.system
                except psutil.NoSuchProcess:
                    continue
            stats.update(peak_bytes=max(stats["peak_bytes"], rss), cpu_s=round(sum(cpu.values()) - baseline.user - baseline.system, 3))
        except psutil.NoSuchProcess:
            continue


def serve(home):
    os.environ.clear()
    os.environ.update(
        HOME=home, TMPDIR=home, CREATORHUB_HOME=home, PATH="/usr/bin:/bin",
        HF_HUB_OFFLINE="1", HF_HUB_DISABLE_TELEMETRY="1", LITELLM_LOCAL_MODEL_COST_MAP="True",
        TOKENIZERS_PARALLELISM="false", OMP_NUM_THREADS="1", OPENBLAS_NUM_THREADS="1",
        NO_PROXY="*", no_proxy="*",
        HINDSIGHT_API_LLM_PROVIDER="none", HINDSIGHT_API_RERANKER_PROVIDER="rrf",
        HINDSIGHT_API_TEXT_SEARCH_EXTENSION_NATIVE_LANGUAGE="simple",
        HINDSIGHT_API_EMBEDDINGS_PROVIDER="onnx",
        HINDSIGHT_API_EMBEDDINGS_ONNX_MODEL_ID="Xenova/bge-small-zh-v1.5",
        HINDSIGHT_API_EMBEDDINGS_ONNX_MODEL_PATH=str(graph),
        HINDSIGHT_API_EMBEDDINGS_ONNX_TOKENIZER_NAME_OR_PATH=str(model),
        HINDSIGHT_API_EMBEDDINGS_ONNX_POOLING="cls",
        HINDSIGHT_API_EMBEDDINGS_ONNX_QUERY_PREFIX="",
        HINDSIGHT_API_EMBEDDINGS_ONNX_PASSAGE_PREFIX="",
        HINDSIGHT_API_ENABLE_AUTO_CONSOLIDATION="false", HINDSIGHT_API_WORKER_ENABLED="false",
        HINDSIGHT_API_ENABLE_KB="false", HINDSIGHT_API_MCP_ENABLED="false",
        HINDSIGHT_API_LOG_LEVEL="error",
    )
    with socket.socket() as sock, socket.socket() as database:
        database.bind(("127.0.0.1", 0))
        pg_port = database.getsockname()[1]
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
    profile = f'(version 1)(allow default)(deny network-outbound)(allow network-outbound (remote ip "localhost:{pg_port}") (remote unix-socket))'
    db = Pg0(name="qc257",port=pg_port,config={"shared_buffers":"32MB"})
    stats = {"peak_bytes": 0}
    done = threading.Event()
    monitor = threading.Thread(target=sample, args=(home, done, stats))
    monitor.start()
    start = time.monotonic()
    process = None
    try:
        instance = db.start()
        if not instance.running or instance.port != pg_port:
            raise RuntimeError("Unexpected pg0 endpoint")
        os.environ["HINDSIGHT_API_DATABASE_URL"] = instance.uri.replace("localhost", "127.0.0.1")
        process = subprocess.Popen([
            "/usr/bin/sandbox-exec", "-p", profile, venv / "bin/hindsight-api",
            "--host", "127.0.0.1", "--port", str(port),
        ], cwd=home, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        while process.poll() is None and time.monotonic() - start < 60:
            conn = HTTPConnection("127.0.0.1", port, timeout=1)
            try:
                conn.request("GET", "/health/ready")
                if conn.getresponse().status == 200:
                    break
            except (OSError, HTTPException):
                pass
            finally:
                conn.close()
            time.sleep(0.1)
        else:
            raise RuntimeError("Hindsight failed to start")
        if not monitor.is_alive():
            raise RuntimeError("Sampling stopped early")
        print(json.dumps(dict(port=port, startup_s=round(time.monotonic() - start, 3))), flush=True)
        return sys.stdin.readline().strip()
    finally:
        done.set()
        monitor.join()
        if process and process.poll() is None:
            process.terminate()
            try:
                process.wait(timeout=10)
            except subprocess.TimeoutExpired:
                process.kill()
                process.wait()
        if pg := postgres(home):
            db.stop()
            if pg.is_running():
                pg.send_signal(signal.SIGINT)
            pg.wait(timeout=10)
        stats["data_KiB"] = int(subprocess.check_output(["du", "-sk", home]).split()[0])
        stats["venv_KiB"] = int(subprocess.check_output(["du", "-sk", venv]).split()[0])
        print(json.dumps(stats), flush=True)


with tempfile.TemporaryDirectory(prefix="qc257-", dir="/tmp") as root:
    if serve(root) == "restart":
        serve(root)
