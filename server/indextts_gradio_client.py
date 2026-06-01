#!/usr/bin/env python3
"""Call the local IndexTTS Gradio API without exposing it to the browser."""

from __future__ import annotations

import json
import os
import shutil
import sys
import time
from pathlib import Path


def emit(payload: dict) -> None:
    print(json.dumps(payload, ensure_ascii=False), flush=True)


def read_payload() -> dict:
    raw = sys.stdin.read()
    if not raw.strip():
        raise ValueError("missing JSON payload")
    return json.loads(raw)


def as_file(value: str):
    from gradio_client import handle_file

    return handle_file(value)


def looks_like_audio_path(value: str) -> bool:
    suffix = Path(value.split("?", 1)[0]).suffix.lower()
    return suffix in {".wav", ".mp3", ".m4a", ".aac", ".flac", ".ogg", ".opus", ".webm", ".mp4"}


def output_path_from_result(result):
    if isinstance(result, (list, tuple)):
        for item in result:
            found = output_path_from_result(item)
            if found:
                return found
        return ""
    if isinstance(result, dict):
        for key in ("path", "value", "name", "url"):
            if result.get(key):
                found = output_path_from_result(result[key])
                if found:
                    return found
        for item in result.values():
            found = output_path_from_result(item)
            if found:
                return found
    if isinstance(result, str):
        value = result.strip()
        if Path(value).exists() or looks_like_audio_path(value):
            return value
    return ""


def normalize_api_name(value) -> str:
    name = str(value or "").strip()
    if not name or name in {"False", "None", "null"}:
        return ""
    return name if name.startswith("/") else f"/{name}"


def add_api_name(names: list[str], value) -> None:
    name = normalize_api_name(value)
    if not name or name in names:
        return
    if name == "/on_example_click":
        return
    names.append(name)


def is_likely_generation_endpoint(name: str) -> bool:
    lower = name.lower()
    if lower in {"/predict", "/gen_single"}:
        return True
    if any(word in lower for word in ("gen", "generate", "synth", "tts", "infer", "audio")):
        return True
    if any(word in lower for word in ("example", "change", "load", "glossary", "update", "input_text")):
        return False
    return True


def collect_client_api_names(client) -> list[str]:
    discovered: list[str] = []
    try:
        endpoints = getattr(client, "endpoints", {}) or {}
        values = endpoints.values() if hasattr(endpoints, "values") else endpoints
        for endpoint in values:
            add_api_name(discovered, getattr(endpoint, "api_name", ""))
    except Exception:
        pass

    try:
        api_info = client.view_api(print_info=False, return_format="dict")
    except TypeError:
        try:
            api_info = client.view_api(print_info=False)
        except Exception:
            api_info = None
    except Exception:
        api_info = None

    def walk(value):
        if isinstance(value, dict):
            for key, item in value.items():
                if isinstance(key, str) and key.startswith("/"):
                    add_api_name(discovered, key)
                if key in {"api_name", "apiName", "named_endpoint"}:
                    add_api_name(discovered, item)
                walk(item)
        elif isinstance(value, list):
            for item in value:
                walk(item)

    walk(api_info)
    return discovered


def build_api_candidates(client, configured: list[str]) -> list[str]:
    candidates: list[str] = []
    for name in configured:
        normalized = normalize_api_name(name)
        if normalized and normalized not in {"/auto", "/discover"}:
            add_api_name(candidates, normalized)
    for name in ["/gen_single", "/predict"]:
        add_api_name(candidates, name)
    discovered = collect_client_api_names(client)
    for name in discovered:
        if is_likely_generation_endpoint(name):
            add_api_name(candidates, name)
    for name in discovered:
        add_api_name(candidates, name)
    return candidates


def build_generation_args(prompt_value, text: str, params: dict, emotion_method=0) -> list:
    return [
        emotion_method,  # emotion from speaker audio
        prompt_value,
        text,
        None,  # no separate emotion reference audio
        0.65,
        0, 0, 0, 0, 0, 0, 0, 0,
        "",
        False,
        int(params.get("maxTextTokensPerSegment") or 120),
        True,
        float(params.get("topP") or 0.8),
        int(params.get("topK") if params.get("topK") is not None else 30),
        float(params.get("temperature") or 0.8),
        float(params.get("lengthPenalty") if params.get("lengthPenalty") is not None else 0),
        int(params.get("numBeams") or 1),
        float(params.get("repetitionPenalty") or 10),
        int(params.get("maxMelTokens") or 1500),
    ]


def prompt_value_variants(prompt_path: str):
    return [
        ("uploaded-file", lambda: as_file(prompt_path)),
        ("server-path", lambda: prompt_path),
    ]


def emotion_method_variants():
    return [
        ("same-voice-reference", "Same as the voice reference"),
        ("emotion-reference-audio", "Use emotion reference audio"),
        ("emotion-vectors", "Use emotion vectors"),
    ]


def main() -> None:
    payload = read_payload()
    base_url = str(payload.get("baseUrl") or "").rstrip("/")
    prompt_path = str(payload.get("promptPath") or "")
    output_path = str(payload.get("outputPath") or "")
    text = str(payload.get("text") or "").strip()
    params = payload.get("params") or {}
    api_names = payload.get("apiNames") or ["auto"]

    if not base_url:
        raise ValueError("baseUrl is required")
    if not text:
        raise ValueError("text is required")
    if not Path(prompt_path).exists():
        raise ValueError("promptPath does not exist")
    if not output_path:
        raise ValueError("outputPath is required")

    from gradio_client import Client

    started = time.perf_counter()
    client = Client(base_url)
    api_candidates = build_api_candidates(client, api_names)
    if not api_candidates:
        raise RuntimeError("未找到 IndexTTS Gradio 生成 API，请在 7860 的 view_api 页面确认生成端点")

    last_error = None
    attempted = []
    errors = []
    for api_name in api_candidates:
        for prompt_label, prompt_factory in prompt_value_variants(prompt_path):
            for emotion_label, emotion_value in emotion_method_variants():
                attempt_label = f"{api_name} prompt={prompt_label} emotion={emotion_label}"
                attempted.append(attempt_label)
                try:
                    args = build_generation_args(prompt_factory(), text, params, emotion_value)
                    job = client.submit(*args, api_name=api_name)
                    result = job.result()
                    result_path = output_path_from_result(result)
                    if not result_path or not Path(result_path).exists():
                        raise RuntimeError(f"Gradio API returned no audio file: {result!r}")
                    Path(output_path).parent.mkdir(parents=True, exist_ok=True)
                    if Path(result_path).resolve() != Path(output_path).resolve():
                        shutil.copyfile(result_path, output_path)
                    size = os.path.getsize(output_path)
                    if size < 800:
                        raise RuntimeError(f"Gradio API returned an empty audio file: {output_path}")
                    emit({
                        "ok": True,
                        "path": output_path,
                        "bytes": size,
                        "apiName": api_name,
                        "promptMode": prompt_label,
                        "emotionMode": emotion_label,
                        "attemptedApiNames": attempted,
                        "elapsedSeconds": max(0.001, time.perf_counter() - started),
                        "textChars": len(text),
                    })
                    return
                except Exception as exc:
                    last_error = exc
                    errors.append(f"{attempt_label}: {exc}")

    raise RuntimeError(
        f"Gradio API 端点不匹配或生成失败，已尝试：{', '.join(attempted) or '无'}；"
        f"最后错误：{last_error or '未知错误'}；"
        f"最近错误：{' | '.join(errors[-4:])}"
    )


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        emit({"ok": False, "error": str(exc)})
        sys.exit(1)
