#!/usr/bin/env python3
"""Small local HTTP bridge for IndexTTS2.

This runs inside the IndexTTS Python environment and exposes only the tiny
surface the video editor needs: health and single-segment generation.
"""

from __future__ import annotations

import argparse
import importlib
import json
import os
import uuid
import sys
import threading
import time
import traceback
import wave
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path


state = {
    "ready": False,
    "loading": True,
    "error": "",
    "device": "",
    "model_version": "",
}
tts = None
tts_lock = threading.Lock()
generation_lock = threading.Lock()
jobs = {}
jobs_lock = threading.Lock()


def json_response(handler: BaseHTTPRequestHandler, status: int, payload: dict) -> None:
    data = json.dumps(payload, ensure_ascii=False).encode("utf-8")
    try:
        handler.send_response(status)
        handler.send_header("Content-Type", "application/json; charset=utf-8")
        handler.send_header("Content-Length", str(len(data)))
        handler.end_headers()
        handler.wfile.write(data)
    except (BrokenPipeError, ConnectionResetError):
        print("client disconnected before JSON response was delivered", flush=True)


def read_json(handler: BaseHTTPRequestHandler) -> dict:
    length = int(handler.headers.get("Content-Length") or "0")
    if length <= 0:
        return {}
    raw = handler.rfile.read(length)
    return json.loads(raw.decode("utf-8"))


def wav_duration(path: str) -> float:
    try:
        with wave.open(path, "rb") as wav:
            frames = wav.getnframes()
            rate = wav.getframerate()
            return frames / float(rate or 1)
    except Exception:
        return 0.0


def public_job(job: dict) -> dict:
    hidden = {"payload"}
    return {key: value for key, value in job.items() if key not in hidden}


def set_job(job_id: str, **patch) -> dict:
    with jobs_lock:
        current = jobs.get(job_id, {})
        next_job = {
            **current,
            **patch,
            "updatedAt": time.time(),
        }
        jobs[job_id] = next_job
        return next_job


def get_job(job_id: str) -> dict | None:
    with jobs_lock:
        job = jobs.get(job_id)
        return dict(job) if job else None


def create_job(payload: dict) -> dict:
    job_id = str(uuid.uuid4())
    text = str(payload.get("text") or "").strip()
    job = {
        "id": job_id,
        "status": "queued",
        "stage": "queued",
        "message": "已进入 IndexTTS Bridge 队列",
        "createdAt": time.time(),
        "updatedAt": time.time(),
        "startedAt": None,
        "endedAt": None,
        "elapsedSeconds": 0,
        "textChars": len(text),
        "cancelRequested": False,
        "payload": payload,
    }
    with jobs_lock:
        jobs[job_id] = job
    worker = threading.Thread(target=run_generation_job, args=(job_id,), daemon=True)
    worker.start()
    return job


def run_generation_job(job_id: str) -> None:
    job = get_job(job_id)
    if not job:
        return
    payload = job.get("payload") or {}
    started = time.perf_counter()
    set_job(
        job_id,
        status="running",
        stage="waiting_for_model",
        message="等待 IndexTTS 模型空闲",
        startedAt=time.time(),
        elapsedSeconds=0,
    )
    try:
        if get_job(job_id).get("cancelRequested"):
            set_job(job_id, status="cancelled", stage="cancelled", message="已取消", endedAt=time.time())
            return
        if not state.get("ready"):
            raise RuntimeError(state.get("error") or "IndexTTS model is not ready")

        text = str(payload.get("text") or "").strip()
        prompt_path = str(payload.get("promptPath") or "").strip()
        output_path = str(payload.get("outputPath") or "").strip()
        max_tokens = int(payload.get("maxTextTokensPerSegment") or 120)
        interval_silence = int(payload.get("intervalSilence") if payload.get("intervalSilence") is not None else 200)
        max_mel_tokens = int(payload.get("maxMelTokens") or 420)
        num_beams = int(payload.get("numBeams") or 1)
        top_k = int(payload.get("topK") or 30)
        top_p = float(payload.get("topP") or 0.8)
        temperature = float(payload.get("temperature") or 0.8)
        repetition_penalty = float(payload.get("repetitionPenalty") or 10.0)
        length_penalty = float(payload.get("lengthPenalty") or 0.0)
        engine = str(payload.get("engine") or "v2-compatible").strip()

        if not text:
            raise ValueError("text is required")
        if not prompt_path or not Path(prompt_path).exists():
            raise ValueError("promptPath does not exist")
        if not output_path:
            raise ValueError("outputPath is required")
        if engine != "v2-compatible":
            raise ValueError("当前只启用稳定的 IndexTTS2 引擎，请使用 v2-compatible")

        Path(output_path).parent.mkdir(parents=True, exist_ok=True)
        with tts_lock:
            model = tts
        if model is None:
            raise RuntimeError("IndexTTS model is not loaded")

        set_job(
            job_id,
            status="running",
            stage="generating",
            message="IndexTTS 模型内部生成中",
            elapsedSeconds=max(0, time.perf_counter() - started),
            outputPath=output_path,
            engine=engine,
        )
        with generation_lock:
            if get_job(job_id).get("cancelRequested"):
                set_job(job_id, status="cancelled", stage="cancelled", message="已取消", endedAt=time.time())
                return
            result = model.infer(
                spk_audio_prompt=prompt_path,
                text=text,
                output_path=output_path,
                verbose=False,
                max_text_tokens_per_segment=max(20, min(240, max_tokens)),
                interval_silence=max(0, min(1000, interval_silence)),
                max_mel_tokens=max(80, min(1500, max_mel_tokens)),
                num_beams=max(1, min(10, num_beams)),
                top_k=max(0, min(100, top_k)),
                top_p=max(0.05, min(1.0, top_p)),
                temperature=max(0.1, min(2.0, temperature)),
                repetition_penalty=max(0.1, min(20.0, repetition_penalty)),
                length_penalty=max(-2.0, min(2.0, length_penalty)),
            )

        elapsed = max(0.001, time.perf_counter() - started)
        final_path = str(result or output_path)
        duration = wav_duration(final_path)
        if get_job(job_id).get("cancelRequested"):
            set_job(job_id, status="cancelled", stage="cancelled", message="已取消", endedAt=time.time())
            return
        set_job(
            job_id,
            status="completed",
            stage="completed",
            message="IndexTTS Bridge 生成完成",
            path=final_path,
            duration=duration,
            engine=engine,
            elapsedSeconds=elapsed,
            rtf=elapsed / duration if duration > 0 else None,
            textChars=len(text),
            endedAt=time.time(),
        )
    except Exception as exc:
        set_job(
            job_id,
            status="failed",
            stage="failed",
            message="IndexTTS Bridge 生成失败",
            error=str(exc),
            trace=traceback.format_exc(limit=6),
            elapsedSeconds=max(0.001, time.perf_counter() - started),
            endedAt=time.time(),
        )


def hf_snapshot_path(hf_home: Path, repo_id: str, *parts: str) -> Path:
    repo_dir = hf_home / "hub" / f"models--{repo_id.replace('/', '--')}"
    ref_path = repo_dir / "refs" / "main"
    if ref_path.exists():
        revision = ref_path.read_text(encoding="utf-8").strip()
        candidate = repo_dir / "snapshots" / revision
        for part in parts:
            candidate = candidate / part
        if candidate.exists():
            return candidate.resolve()
    snapshots_dir = repo_dir / "snapshots"
    if snapshots_dir.exists():
        for snapshot in snapshots_dir.iterdir():
            candidate = snapshot
            for part in parts:
                candidate = candidate / part
            if candidate.exists():
                return candidate.resolve()
    raise FileNotFoundError(f"本地模型缓存缺失：{repo_id}/{'/'.join(parts)}")


def patch_indextts_hf_loaders(infer_v2, hf_home: Path) -> None:
    w2v_path = hf_snapshot_path(hf_home, "facebook/w2v-bert-2.0")
    maskgct_semantic = hf_snapshot_path(hf_home, "amphion/MaskGCT", "semantic_codec", "model.safetensors")

    feature_cls = infer_v2.SeamlessM4TFeatureExtractor
    original_feature_from_pretrained = feature_cls.from_pretrained

    def feature_from_pretrained(name_or_path, *args, **kwargs):
        if str(name_or_path) == "facebook/w2v-bert-2.0":
            kwargs["local_files_only"] = True
            return original_feature_from_pretrained(str(w2v_path), *args, **kwargs)
        return original_feature_from_pretrained(name_or_path, *args, **kwargs)

    feature_cls.from_pretrained = feature_from_pretrained

    maskgct_utils = importlib.import_module("indextts.utils.maskgct_utils")
    model_cls = maskgct_utils.Wav2Vec2BertModel
    original_model_from_pretrained = model_cls.from_pretrained

    def model_from_pretrained(name_or_path, *args, **kwargs):
        if str(name_or_path) == "facebook/w2v-bert-2.0":
            kwargs["local_files_only"] = True
            return original_model_from_pretrained(str(w2v_path), *args, **kwargs)
        return original_model_from_pretrained(name_or_path, *args, **kwargs)

    model_cls.from_pretrained = model_from_pretrained

    def local_hf_hub_download(repo_id, filename=None, *args, **kwargs):
        if str(repo_id) == "amphion/MaskGCT" and str(filename or "") == "semantic_codec/model.safetensors":
            return str(maskgct_semantic)
        kwargs["local_files_only"] = True
        return infer_v2._original_hf_hub_download(repo_id, filename=filename, *args, **kwargs)

    if not hasattr(infer_v2, "_original_hf_hub_download"):
        infer_v2._original_hf_hub_download = infer_v2.hf_hub_download
    infer_v2.hf_hub_download = local_hf_hub_download


def load_model(args: argparse.Namespace) -> None:
    global tts
    try:
        project_dir = Path(args.project_dir).resolve()
        os.chdir(project_dir)
        sys.path.insert(0, str(project_dir))
        sys.path.insert(0, str(project_dir / "indextts"))

        hf_home = Path(args.hf_home).resolve()
        hub_cache = hf_home / "hub"
        os.environ["HF_HOME"] = str(hf_home)
        os.environ["HF_HUB_CACHE"] = str(hub_cache)

        # infer_v2 sets HF_HUB_CACHE to ./checkpoints/hf_cache at import time.
        # Reset it before model construction so cached shared models can be found.
        os.environ["HF_HOME"] = str(hf_home)
        os.environ["HF_HUB_CACHE"] = str(hub_cache)
        try:
            import huggingface_hub.constants as hf_constants
            hf_constants.HF_HOME = str(hf_home)
            hf_constants.HF_HUB_CACHE = str(hub_cache)
        except Exception:
            pass
        infer_v2 = importlib.import_module("indextts.infer_v2")
        patch_indextts_hf_loaders(infer_v2, hf_home)

        model = infer_v2.IndexTTS2(
            cfg_path=str(project_dir / "checkpoints" / "config.yaml"),
            model_dir=str(project_dir / "checkpoints"),
            use_fp16=args.fp16,
            device=args.device or None,
            use_cuda_kernel=args.cuda_kernel,
            use_deepspeed=args.deepspeed,
        )
        with tts_lock:
            tts = model
            state.update({
                "ready": True,
                "loading": False,
                "error": "",
                "device": str(getattr(model, "device", "")),
                "model_version": str(getattr(model, "model_version", "") or ""),
            })
    except Exception:
        state.update({
            "ready": False,
            "loading": False,
            "error": traceback.format_exc(limit=10),
        })


class Handler(BaseHTTPRequestHandler):
    server_version = "IndexTTSBridge/1.0"

    def log_message(self, fmt: str, *args) -> None:
        print(fmt % args, flush=True)

    def do_GET(self) -> None:
        if self.path.startswith("/health"):
            json_response(self, 200, {"ok": True, **state})
            return
        if self.path.startswith("/jobs/"):
            job_id = self.path.split("/jobs/", 1)[1].split("?", 1)[0].strip("/")
            job = get_job(job_id)
            if not job:
                json_response(self, 404, {"ok": False, "error": "job not found"})
                return
            if job.get("status") == "running" and job.get("startedAt"):
                job["elapsedSeconds"] = max(0, time.time() - float(job.get("startedAt") or time.time()))
            json_response(self, 200, {"ok": True, **public_job(job)})
            return
        json_response(self, 404, {"ok": False, "error": "not found"})

    def do_POST(self) -> None:
        if self.path.startswith("/jobs/") and self.path.rstrip("/").endswith("/cancel"):
            job_id = self.path.split("/jobs/", 1)[1].split("/cancel", 1)[0].strip("/")
            job = get_job(job_id)
            if not job:
                json_response(self, 404, {"ok": False, "error": "job not found"})
                return
            next_job = set_job(job_id, cancelRequested=True, message="已请求取消，当前模型调用结束后停止")
            json_response(self, 200, {"ok": True, **public_job(next_job)})
            return
        if self.path.startswith("/jobs"):
            if not state.get("ready"):
                status = 503 if state.get("loading") else 500
                json_response(self, status, {"ok": False, **state})
                return
            try:
                payload = read_json(self)
                job = create_job(payload)
                json_response(self, 202, {"ok": True, **public_job(job)})
            except Exception as exc:
                json_response(self, 500, {
                    "ok": False,
                    "error": str(exc),
                    "trace": traceback.format_exc(limit=6),
                })
            return
        if not self.path.startswith("/generate"):
            json_response(self, 404, {"ok": False, "error": "not found"})
            return
        if not state.get("ready"):
            status = 503 if state.get("loading") else 500
            json_response(self, status, {"ok": False, **state})
            return
        try:
            payload = read_json(self)
            text = str(payload.get("text") or "").strip()
            prompt_path = str(payload.get("promptPath") or "").strip()
            output_path = str(payload.get("outputPath") or "").strip()
            max_tokens = int(payload.get("maxTextTokensPerSegment") or 120)
            interval_silence = int(payload.get("intervalSilence") if payload.get("intervalSilence") is not None else 200)
            max_mel_tokens = int(payload.get("maxMelTokens") or 420)
            num_beams = int(payload.get("numBeams") or 1)
            top_k = int(payload.get("topK") or 30)
            top_p = float(payload.get("topP") or 0.8)
            temperature = float(payload.get("temperature") or 0.8)
            repetition_penalty = float(payload.get("repetitionPenalty") or 10.0)
            length_penalty = float(payload.get("lengthPenalty") or 0.0)
            engine = str(payload.get("engine") or "v2-compatible").strip()
            if not text:
                raise ValueError("text is required")
            if not prompt_path or not Path(prompt_path).exists():
                raise ValueError("promptPath does not exist")
            if not output_path:
                raise ValueError("outputPath is required")
            Path(output_path).parent.mkdir(parents=True, exist_ok=True)
            if engine != "v2-compatible":
                raise ValueError("当前只启用稳定的 IndexTTS2 引擎，请使用 v2-compatible")
            with tts_lock:
                model = tts
            if model is None:
                raise RuntimeError("IndexTTS model is not loaded")
            engine = "v2-compatible"
            started = time.perf_counter()
            with generation_lock:
                result = model.infer(
                    spk_audio_prompt=prompt_path,
                    text=text,
                    output_path=output_path,
                    verbose=False,
                    max_text_tokens_per_segment=max(20, min(240, max_tokens)),
                    interval_silence=max(0, min(1000, interval_silence)),
                    max_mel_tokens=max(80, min(1500, max_mel_tokens)),
                    num_beams=max(1, min(10, num_beams)),
                    top_k=max(0, min(100, top_k)),
                    top_p=max(0.05, min(1.0, top_p)),
                    temperature=max(0.1, min(2.0, temperature)),
                    repetition_penalty=max(0.1, min(20.0, repetition_penalty)),
                    length_penalty=max(-2.0, min(2.0, length_penalty)),
                )
            elapsed = max(0.001, time.perf_counter() - started)
            final_path = str(result or output_path)
            duration = wav_duration(final_path)
            json_response(self, 200, {
                "ok": True,
                "path": final_path,
                "duration": duration,
                "engine": engine,
                "elapsedSeconds": elapsed,
                "rtf": elapsed / duration if duration > 0 else None,
                "textChars": len(text),
            })
        except Exception as exc:
            json_response(self, 500, {
                "ok": False,
                "error": str(exc),
                "trace": traceback.format_exc(limit=6),
            })


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--host", default=os.environ.get("INDEXTTS_BRIDGE_HOST", "127.0.0.1"))
    parser.add_argument("--port", type=int, default=int(os.environ.get("INDEXTTS_BRIDGE_PORT", "7862")))
    parser.add_argument("--project-dir", default=os.environ.get("INDEXTTS_PROJECT_DIR", "."))
    parser.add_argument("--hf-home", default=os.environ.get("INDEXTTS_HF_HOME", ""))
    parser.add_argument("--fp16", action="store_true")
    parser.add_argument("--deepspeed", action="store_true")
    parser.add_argument("--cuda-kernel", action="store_true")
    parser.add_argument("--device", default=os.environ.get("INDEXTTS_DEVICE", ""))
    args = parser.parse_args()
    if not args.hf_home:
        args.hf_home = str(Path(args.project_dir).resolve() / ".huggingface")

    loader = threading.Thread(target=load_model, args=(args,), daemon=True)
    loader.start()
    server = ThreadingHTTPServer((args.host, args.port), Handler)
    server.bridge_args = args
    server.project_dir = args.project_dir
    print(f"IndexTTS bridge listening on http://{args.host}:{args.port}", flush=True)
    server.serve_forever()


if __name__ == "__main__":
    main()
