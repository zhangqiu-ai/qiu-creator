"""Exercise the real pipe contract with synthetic inputs, without a service."""

import json
import math
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import time
import unittest

SCRIPT = Path(__file__).with_name("worker.py").resolve()
CLI = [sys.executable, "-I", "-B", str(SCRIPT)]


def lines(requests, home=None):
    with tempfile.TemporaryDirectory() as data:
        env = {"HOME": home or str(Path.home()), "CREATORHUB_HOME": data}
        result = subprocess.run(
            CLI, input=requests, capture_output=True, env=env, check=True, timeout=30
        )
    return [json.loads(line) for line in result.stdout.splitlines()]


class Protocol(unittest.TestCase):
    def test_invalid_requests_and_recovery(self):
        replies = lines(
            b'bad\n{"id":1,"op":"embed","texts":[1]}\n'
            b'{"id":2,"op":"generate","system":"","prompt":"private","max_tokens":true}\n'
            b'{"id":3,"op":"unknown"}\n'
            + b"x" * (2 * 1024 * 1024 + 8)
            + b'\n{"id":"ok","op":"embed","texts":[]}\n'
        )
        self.assertEqual([r["id"] for r in replies], [None, 1, 2, 3, None, "ok"])
        for reply in replies[:-1]:
            self.assertEqual(set(reply), {"id", "error"})
            self.assertNotIn("private", reply["error"])
        self.assertEqual(replies[-1], {"id": "ok", "vectors": []})

    def test_absent_models_do_not_download_or_echo_content(self):
        with tempfile.TemporaryDirectory() as home:
            replies = lines(
                b'{"id":4,"op":"embed","texts":["private"]}\n'
                b'{"id":5,"op":"generate","system":"","prompt":"private","max_tokens":1}\n',
                home,
            )
            self.assertEqual(list(Path(home).iterdir()), [])
        self.assertEqual([r["id"] for r in replies], [4, 5])
        for reply in replies:
            self.assertEqual(set(reply), {"id", "error"})
            self.assertNotIn("private", reply["error"])

    def test_bad_model_hash_fails_before_inference(self):
        with tempfile.TemporaryDirectory() as home:
            folder = Path(home) / ".local/share/qiu-creator-memory-v2/encoder"
            folder.mkdir(parents=True)
            (folder / "config.json").write_text("{}")
            replies = lines(b'{"id":6,"op":"embed","texts":["private"]}\n', home)
        self.assertEqual(replies, [{"id": 6, "error": "本機模型雜湊不符"}])

    def test_manifest(self):
        manifest = json.loads(subprocess.check_output([*CLI, "--manifest"]))
        self.assertEqual(manifest["args"], CLI[1:])
        self.assertTrue(Path(manifest["python"]).is_absolute())
        self.assertEqual(manifest["script"], str(SCRIPT))
        self.assertEqual(manifest["encoder"]["dimension"], 1024)


class RealModels(unittest.TestCase):
    def test_resident_inference(self):
        manifest = json.loads(subprocess.check_output([*CLI, "--manifest"]))
        self.assertEqual([manifest["python"], *manifest["args"]], CLI)
        with tempfile.TemporaryDirectory() as data, subprocess.Popen(
            CLI, stdin=subprocess.PIPE, stdout=subprocess.PIPE, encoding="utf-8",
            env={"HOME": str(Path.home()), "CREATORHUB_HOME": data},
        ) as process:
            def ask(request_id, **request):
                started = time.monotonic()
                print(json.dumps(dict(id=request_id, **request)), file=process.stdin, flush=True)
                reply = json.loads(process.stdout.readline())
                elapsed = time.monotonic() - started
                print(f"{request_id} {elapsed:.3f}s", flush=True)
                self.assertEqual(reply["id"], request_id)
                self.assertNotIn("error", reply)
                return reply

            try:
                query = "哪裡可以借書？"
                texts = [query, "The public library lends novels.", "雨後山谷出現彩虹。"]
                vectors = ask("embed-cold", op="embed", texts=texts)["vectors"]
                self.assertEqual(len(vectors), len(texts))
                for vector in vectors:
                    self.assertEqual(len(vector), 1024)
                    self.assertAlmostEqual(math.hypot(*vector), 1, places=5)

                def cosine(a, b):
                    return sum(x * y for x, y in zip(a, b, strict=True))

                scores = [cosine(vectors[0], other) for other in vectors[1:]]
                print("cosine", scores, flush=True)
                self.assertGreater(scores[0], scores[1])
                single = ask("embed-warm", op="embed", texts=[query])["vectors"][0]
                self.assertGreater(cosine(single, vectors[0]), 0.999)
                for phase, value in (("cold", 17), ("warm", 42)):
                    answer = ask(
                        f"generate-{phase}", op="generate",
                        system='只回傳 JSON 物件，格式為 {"n":整數}，不要說明或使用 Markdown。',
                        prompt=f"合成郵包的編號是 {value}。請提取編號。", max_tokens=32,
                    )
                    print(answer["text"], flush=True)
                    self.assertEqual(json.loads(answer["text"]), {"n": value})
            finally:
                process.stdin.close()
                self.assertEqual(process.wait(timeout=15), 0)
            self.assertEqual(process.stdout.read(), "")


if __name__ == "__main__":
    unittest.main()
