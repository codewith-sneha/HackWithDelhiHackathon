
from __future__ import annotations

import logging
import os
import re
import uuid
from typing import Callable, Optional
import requests
from urllib.parse import parse_qs, urlparse

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field
from qdrant_client import models

log = logging.getLogger("agent.youtube")

# Same env vars as the agent, so the payload field names stay in sync.
F_TEXT = os.getenv("FIELD_TEXT", "text")
F_SOURCE = os.getenv("FIELD_SOURCE", "lecture_id")
F_KIND = os.getenv("FIELD_KIND", "source_type")
F_START = os.getenv("FIELD_START", "start_sec")
F_END = os.getenv("FIELD_END", "end_sec")
F_PAGE = os.getenv("FIELD_PAGE", "page_num")
F_SLIDE = os.getenv("FIELD_SLIDE", "slide")
F_URL = os.getenv("FIELD_URL", "url")
F_COURSE = os.getenv("FIELD_COURSE", "course_id")

CHUNK_SECONDS = float(os.getenv("YT_CHUNK_SECONDS", "30"))
CHUNK_MAX_CHARS = int(os.getenv("YT_CHUNK_MAX_CHARS", "700"))


class InvalidYouTubeURL(ValueError):
    pass


class TranscriptUnavailable(RuntimeError):
    pass


# ---------- 1. URL -> video id (we never fetch the URL itself, only extract the id) ----------
_ID_RE = re.compile(r"[A-Za-z0-9_-]{11}")


def parse_video_id(url: str) -> Optional[str]:
    s = (url or "").strip()
    if _ID_RE.fullmatch(s):
        return s
    if "://" not in s:
        s = "https://" + s
    u = urlparse(s)
    host = (u.hostname or "").lower().removeprefix("www.").removeprefix("m.")
    vid = None
    if host == "youtu.be":
        vid = u.path.lstrip("/").split("/")[0]
    elif host in ("youtube.com", "music.youtube.com", "youtube-nocookie.com"):
        if u.path == "/watch":
            vid = (parse_qs(u.query).get("v") or [None])[0]
        else:
            parts = [p for p in u.path.split("/") if p]
            if len(parts) >= 2 and parts[0] in ("embed", "shorts", "live", "v"):
                vid = parts[1]
    return vid if vid and _ID_RE.fullmatch(vid) else None

def fetch_supadata_transcript(video_id: str) -> list[dict]:
    api_key = os.getenv("SUPADATA_API_KEY")

    if not api_key:
        raise TranscriptUnavailable(
            "Supadata API key is not configured."
        )

    try:
        response = requests.get(
            "https://api.supadata.ai/v1/transcript",
            headers={"x-api-key": api_key},
            params={
                "url": f"https://www.youtube.com/watch?v={video_id}",
                "lang": "en",
                "text": "false",
                "mode": "native",
            },
            timeout=60,
        )

        if response.status_code != 200:
            log.warning(
                "Supadata returned HTTP %s for %s",
                response.status_code,
                video_id,
            )
            raise TranscriptUnavailable(
                f"Supadata transcript request failed ({response.status_code})."
            )

        data = response.json()
        content = data.get("content")

        if not isinstance(content, list) or not content:
            raise TranscriptUnavailable(
                "No timestamped transcript available from Supadata."
            )

        if data.get("lang") != "en":
            raise TranscriptUnavailable(
                "English transcript is unavailable."
            )

        segments = [
            {
                "text": item["text"],
                "start": float(item["offset"]) / 1000,
                "duration": float(item["duration"]) / 1000,
            }
            for item in content
        ]

        log.info("Supadata transcript fetched for %s", video_id)

        return sorted(segments, key=lambda s: s["start"])

    except TranscriptUnavailable:
        raise

    except Exception as e:
        log.warning(
            "Supadata failed for %s: %s",
            video_id,
            type(e).__name__,
        )
        raise TranscriptUnavailable(
            "Could not retrieve transcript from Supadata."
        ) from e

# ---------- 2. captions ----------
def fetch_transcript(video_id: str) -> list[dict]:
    """Returns [{'text', 'start', 'duration'}, ...]. Prefers English; otherwise machine-translates
    to English, because the embedding model (bge-small-en) is English-only."""
    from youtube_transcript_api import YouTubeTranscriptApi

    api = YouTubeTranscriptApi()
    try:
        try:
            return api.fetch(video_id, languages=["en", "en-US", "en-GB", "en-IN"]).to_raw_data()
        except Exception as e:  # noqa: BLE001
            if type(e).__name__ != "NoTranscriptFound":
                raise
            for t in api.list(video_id):
                if t.is_translatable:
                    return t.translate("en").fetch().to_raw_data()
            raise
    except Exception as e:  # noqa: BLE001 - classify by name so it survives library version changes
        name = type(e).__name__
        log.warning("transcript fetch failed for %s: %s", video_id, name)
        if name in ("TranscriptsDisabled", "NoTranscriptFound"):
            raise TranscriptUnavailable("This video has no captions, so it can't be processed yet.") from e
        if name in ("VideoUnavailable", "VideoUnplayable", "InvalidVideoId"):
            raise TranscriptUnavailable("This video is unavailable or private.") from e
        if name in ("IpBlocked", "RequestBlocked"):
            log.info(
                "YouTube blocked request for %s. Trying Supadata.",
                video_id,
            )
            return fetch_supadata_transcript(video_id)
        raise TranscriptUnavailable(
            f"Couldn't fetch the transcript ({name})."
        ) from e


# ---------- 3. captions -> chunks (~30 s each, with real start/end times) ----------
def chunk_segments(segs: list[dict], target_sec: float = CHUNK_SECONDS,
                   max_chars: int = CHUNK_MAX_CHARS) -> list[tuple[str, float, float]]:
    out: list[tuple[str, float, float]] = []
    parts: list[str] = []
    c_start = c_end = 0.0
    chars = 0

    def flush():
        nonlocal parts, chars
        if parts:
            out.append((" ".join(parts), c_start, max(c_end, c_start)))
        parts, chars = [], 0

    for s in segs:
        text = " ".join(str(s.get("text", "")).split())
        if not text or re.fullmatch(r"\[[^\]]*\]", text):  # skip "[Music]" style tags
            continue
        start = float(s.get("start", 0.0))
        end = start + float(s.get("duration") or 0.0)
        if parts and (end - c_start > target_sec or chars + len(text) > max_chars):
            flush()
        if not parts:
            c_start, c_end = start, end
        parts.append(text)
        c_end = max(c_end, end)
        chars += len(text) + 1
    flush()
    return out


# ---------- 4. chunks -> Qdrant ----------
def _video_flt(video_id: str, course_id: Optional[str]) -> models.Filter:
    must = [models.FieldCondition(key=F_SOURCE, match=models.MatchValue(value=video_id))]
    if course_id:
        must.append(models.FieldCondition(key=F_COURSE, match=models.MatchValue(value=course_id)))
    return models.Filter(must=must)


def ingest_youtube(agent, url: str, course_id: Optional[str] = None, force: bool = False) -> dict:
    video_id = parse_video_id(url)
    if not video_id:
        raise InvalidYouTubeURL("That doesn't look like a YouTube link.")

    qd, cfg = agent.qd, agent.cfg
    flt = _video_flt(video_id, course_id)
    existing = qd.count(cfg.collection, count_filter=flt, exact=True).count
    if existing and not force:
        return {"video_id": video_id, "chunks": existing, "already_ingested": True}
    if existing:
        qd.delete(cfg.collection, points_selector=models.FilterSelector(filter=flt))

    chunks = chunk_segments(fetch_transcript(video_id))
    if not chunks:
        raise TranscriptUnavailable("The captions for this video were empty.")

    watch_url = f"https://www.youtube.com/watch?v={video_id}"
    points = []
    for i, (text, start, end) in enumerate(chunks):
        payload = {F_TEXT: text, F_SOURCE: video_id, F_KIND: "video", F_START: start, F_END: end,
                   F_PAGE: -1, F_SLIDE: -1, F_URL: watch_url}
        if course_id:
            payload[F_COURSE] = course_id
        vec = agent.embed(text)  # the agent's own embedder => vectors match what /chat searches with
        points.append(models.PointStruct(
            id=str(uuid.uuid5(uuid.NAMESPACE_URL, f"{course_id or ''}:{video_id}:{i}")),
            vector={cfg.vector_name: vec} if cfg.vector_name else vec,
            payload=payload,
        ))
    for i in range(0, len(points), 64):
        qd.upsert(collection_name=cfg.collection, points=points[i:i + 64])

    return {"video_id": video_id, "chunks": len(points), "duration_sec": chunks[-1][2],
            "already_ingested": False}


# ---------- 5. HTTP endpoint ----------
class YouTubeIn(BaseModel):
    url: str = Field(min_length=5, max_length=300)
    course_id: Optional[str] = None


def make_router(get_agent: Callable[[], object]) -> APIRouter:
    router = APIRouter()

    @router.post("/youtube/ingest")
    def youtube_ingest(body: YouTubeIn) -> dict:
        # Plain `def`: FastAPI runs it in a thread pool, same as /chat.
        try:
            return ingest_youtube(get_agent(), body.url, body.course_id)
        except InvalidYouTubeURL as e:
            raise HTTPException(status_code=400, detail=str(e))
        except TranscriptUnavailable as e:
            raise HTTPException(status_code=422, detail=str(e))

    return router