"""K-AI MUSIC 공용 음향 엔진(`kaim-audio-engine`) 버전 단일 출처.

`main.py`(/health·FastAPI 버전)와 `pipeline.py`(모든 작업 리포트의 `engine` 문자열)가
같은 값을 읽는다. 버전을 올릴 때는 이 파일만 고친다.
"""
from __future__ import annotations

ENGINE_NAME = "kaim-audio-engine"
ENGINE_VERSION = "0.3.1"


def engine_label() -> str:
    """리포트에 남는 엔진 식별 문자열 (예: `kaim-audio-engine 0.3.1`)."""
    return f"{ENGINE_NAME} {ENGINE_VERSION}"
