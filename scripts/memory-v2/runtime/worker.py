"""Local MLX inference over a single JSONL pipe. No model downloads or tools."""

import hashlib
import json
import os
import sys
from functools import cache
from pathlib import Path

ROOT = Path.home() / ".local/share/qiu-creator-memory-v2"
SCRIPT = Path(__file__).resolve()
LOCK = SCRIPT.with_name("runtime.lock.json")
SPEC = json.loads(LOCK.read_bytes())
LINE_LIMIT = 2 * 1024 * 1024


def manifest():
    return {
        "version": 1,
        "python": str(ROOT / "venv/bin/python"),
        "script": str(SCRIPT),
        "args": ["-I", "-B", str(SCRIPT)],
        "model_version": "mlx-" + hashlib.sha256(LOCK.read_bytes() + SCRIPT.read_bytes()).hexdigest(),
        "lock_sha256": hashlib.sha256(LOCK.read_bytes()).hexdigest(),
        "encoder": SPEC["encoder"],
        "generator": SPEC["generator"],
    }


class RequestError(Exception):
    """Only constant, non-sensitive messages may be returned to the caller."""


@cache
def load(role):
    directory = ROOT / role
    try:
        for name, expected in SPEC[role]["files"].items():
            with (directory / name).open("rb") as src:
                if hashlib.file_digest(src, "sha256").hexdigest() != expected["sha256"]:
                    raise RequestError("本機模型雜湊不符")
        # MLX also discovers optional overrides and additional weight shards.
        if (
            list(directory.glob("model*.safetensors")) != [directory / "model.safetensors"]
            or (directory / "generation_config.json").exists()
            or (directory / "hf_quant_config.json").exists()
        ):
            raise RequestError("本機模型目錄含未核對的設定或權重")

        from mlx_lm.utils import load_model
        from tokenizers import Tokenizer

        tokenizer = Tokenizer.from_file(str(directory / "tokenizer.json"))
        # Treat embedded ChatML delimiters in untrusted content as ordinary text.
        tokenizer.encode_special_tokens = True
        model, _ = load_model(directory, trust_remote_code=False)
        return model, tokenizer
    except RequestError:
        raise
    except Exception:
        raise RequestError("無法載入本機模型或推理依賴") from None


def embed(texts):
    spec = SPEC["encoder"]
    if not isinstance(texts, list) or not all(isinstance(t, str) for t in texts):
        raise RequestError("texts 必須是字串陣列")
    if len(texts) > spec["max_batch"]:
        raise RequestError("文字筆數超出上限")
    if not texts:
        return []
    model, tokenizer = load("encoder")
    import mlx.core as mx

    # The pinned tokenizer appends EOS. Pool the last real token before
    # right padding, which cannot affect earlier causal attention positions.
    rows = [tokenizer.encode(t).ids for t in texts]
    if any(len(row) > spec["max_tokens"] for row in rows):
        raise RequestError("向量輸入超出長度上限")
    vectors = []
    start = 0
    while start < len(rows):
        end = start + 1
        width = len(rows[start])
        while end < min(len(rows), start + 16):
            new_width = max(width, len(rows[end]))
            if new_width * (end + 1 - start) > 4096:
                break
            width = new_width
            end += 1
        batch = rows[start:end]
        tokens = mx.array([row + [0] * (width - len(row)) for row in batch])
        last = mx.array([len(row) - 1 for row in batch])
        hidden = model.model(tokens)[mx.arange(len(batch)), last].astype(mx.float32)
        normalized = hidden / mx.linalg.norm(hidden, axis=1, keepdims=True)
        if normalized.shape[1] != spec["dimension"] or not mx.all(mx.isfinite(normalized)).item():
            raise RequestError("模型向量無效")
        vectors.extend(normalized.tolist())
        start = end
    return vectors


def generate(system, prompt, limit):
    spec = SPEC["generator"]
    if not isinstance(system, str) or not isinstance(prompt, str):
        raise RequestError("system 和 prompt 必須是字串")
    if type(limit) is not int or not 1 <= limit <= spec["max_tokens"]:
        raise RequestError("max_tokens 超出範圍")
    model, tokenizer = load("generator")
    import mlx.core as mx
    from mlx_lm.generate import generate_step

    # Qwen3 Instruct 2507, two messages, no tools or reasoning prefix.
    start = tokenizer.token_to_id("<|im_start|>")
    end = tokenizer.token_to_id("<|im_end|>")
    eos = tokenizer.token_to_id("<|endoftext|>")

    def encode(text):
        return tokenizer.encode(text, add_special_tokens=False).ids

    ids = []
    for role, content in (("system", system), ("user", prompt)):
        ids.extend([start, *encode(role + "\n" + content), end, *encode("\n")])
    ids.extend([start, *encode("assistant\n")])
    if len(ids) + limit > spec["max_context"]:
        raise RequestError("生成輸入與輸出預算超出上下文上限")
    output = []
    for token, _ in generate_step(mx.array(ids), model, max_tokens=limit):
        if token in (end, eos):
            break
        output.append(token)
    return tokenizer.decode(output)


def respond(line):
    request_id = None
    try:
        request = json.loads(line.decode("utf-8"))
        if not isinstance(request, dict) or type(request.get("id")) not in (str, int):
            raise RequestError("請提供字串或整數 id")
        request_id = request["id"]
        if request.get("op") == "embed":
            return {"id": request_id, "vectors": embed(request.get("texts"))}
        if request.get("op") == "generate":
            text = generate(request.get("system"), request.get("prompt"), request.get("max_tokens"))
            return {"id": request_id, "text": text}
        raise RequestError("不支援的操作")
    except RequestError as error:
        return {"id": request_id, "error": str(error)}
    except (UnicodeError, json.JSONDecodeError, RecursionError):
        return {"id": request_id, "error": "無效的 JSONL 請求"}
    except Exception:
        return {"id": request_id, "error": "本機推理失敗"}


def serve():
    os.environ.update(
        HF_HOME=str(ROOT / "hf"),
        HF_TOKEN_PATH=os.devnull,
        HF_HUB_OFFLINE="1",
        TRANSFORMERS_OFFLINE="1",
        HF_HUB_DISABLE_TELEMETRY="1",
        HF_HUB_DISABLE_IMPLICIT_TOKEN="1",
        TOKENIZERS_PARALLELISM="false",
    )
    # Keep native library diagnostics off the protocol descriptor as well.
    output = os.fdopen(os.dup(1), "w", encoding="utf-8")
    os.dup2(2, 1)
    source = sys.stdin.buffer
    while line := source.readline(LINE_LIMIT + 1):
        if len(line) > LINE_LIMIT:
            while line and not line.endswith(b"\n"):
                line = source.readline(LINE_LIMIT + 1)
            result = {"id": None, "error": "請求超出長度上限"}
        else:
            result = respond(line)
        print(json.dumps(result, separators=(",", ":"), allow_nan=False), file=output, flush=True)


if __name__ == "__main__":
    if sys.argv[1:] == ["--manifest"]:
        print(json.dumps(manifest(), indent=2))
    elif len(sys.argv) == 1:
        serve()
    else:
        sys.exit("用法：worker.py [--manifest]")
