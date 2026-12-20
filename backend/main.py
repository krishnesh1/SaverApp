import base64
from contextlib import contextmanager
import hmac
import ipaddress
import os
import shutil
import socket
import tempfile
from typing import Optional
from urllib.parse import urljoin, urlparse

import httpx
import yt_dlp
from fastapi import BackgroundTasks, FastAPI, Header, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, StreamingResponse

app = FastAPI()
app.add_middleware(CORSMiddleware, allow_origins=["*"], allow_methods=["*"], allow_headers=["*"])

API_KEY = os.getenv("APP_API_KEY", "change-me")
MAX_FILESIZE = 500 * 1024 * 1024  # 500 MB safety cap for server-side downloads
BASE_OPTS = {"quiet": True, "no_warnings": True, "noplaylist": True, "socket_timeout": 20}
DEFAULT_SECRET_COOKIES_PATH = "/etc/secrets/cookies.txt"


def load_cookies_text() -> Optional[str]:
    """Load Netscape-format cookies text from Render secret file or env var."""
    cookies_file = os.getenv("YTDLP_COOKIES_FILE", "").strip()
    if not cookies_file and os.path.isfile(DEFAULT_SECRET_COOKIES_PATH):
        cookies_file = DEFAULT_SECRET_COOKIES_PATH
    if cookies_file and os.path.isfile(cookies_file):
        with open(cookies_file, "r", encoding="utf-8") as f:
            content = f.read().strip()
            if content:
                return content + "\n"

    b64_val = os.getenv("YTDLP_COOKIES_B64", "").strip()
    if b64_val:
        decoded = base64.b64decode(b64_val).decode("utf-8").strip()
        if decoded:
            return decoded + "\n"

    raw_val = os.getenv("YTDLP_COOKIES", "").strip()
    if raw_val:
        if "\n" not in raw_val and "\\n" in raw_val:
            raw_val = raw_val.replace("\\n", "\n")
        return raw_val + "\n"

    return None


@contextmanager
def ydl_session(extra_opts: dict):
    """Yield yt-dlp options with an isolated writable cookiefile when configured."""
    opts = {**BASE_OPTS, **extra_opts}
    cookie_path: Optional[str] = None
    try:
        cookies_text = load_cookies_text()
        if cookies_text:
            fd, cookie_path = tempfile.mkstemp(prefix="yt_cookies_", suffix=".txt")
            with os.fdopen(fd, "w", encoding="utf-8") as f:
                f.write(cookies_text)
            opts["cookiefile"] = cookie_path
        yield opts
    finally:
        if cookie_path:
            try:
                os.remove(cookie_path)
            except OSError:
                pass


def check_key(key: Optional[str]):
    if not key or not hmac.compare_digest(key, API_KEY):
        raise HTTPException(401, "Unauthorized")


def check_url(url: str):
    """Only allow public http(s) links (blocks localhost / private network targets)."""
    p = urlparse(url)
    if p.scheme not in ("http", "https") or not p.hostname:
        raise HTTPException(400, "Invalid link")
    if p.username or p.password:
        raise HTTPException(400, "Invalid link")
    try:
        for res in socket.getaddrinfo(p.hostname, None):
            ip = ipaddress.ip_address(res[4][0])
            if ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_reserved or ip.is_multicast:
                raise HTTPException(400, "Blocked address")
    except socket.gaierror:
        raise HTTPException(400, "Unknown host")


def open_safe_stream(target_url: str, headers: dict, max_redirects: int = 5):
    """Open a streaming GET while validating every redirect target against SSRF checks."""
    client = httpx.Client(
        follow_redirects=False,
        timeout=httpx.Timeout(connect=20.0, read=60.0, write=20.0, pool=20.0),
    )
    current_url = target_url
    try:
        for _ in range(max_redirects + 1):
            check_url(current_url)
            upstream = client.send(
                client.build_request("GET", current_url, headers=headers),
                stream=True,
            )
            if upstream.status_code in (301, 302, 303, 307, 308):
                location = upstream.headers.get("location")
                upstream.close()
                if not location:
                    client.close()
                    raise HTTPException(502, "Invalid redirect from source")
                current_url = urljoin(current_url, location)
                continue
            return client, upstream
        client.close()
        raise HTTPException(502, "Too many redirects from source")
    except HTTPException:
        client.close()
        raise
    except Exception as e:
        client.close()
        raise HTTPException(502, f"Source request failed: {str(e)[:200]}")


def get_info(url: str) -> dict:
    try:
        with ydl_session({"skip_download": True}) as opts:
            with yt_dlp.YoutubeDL(opts) as ydl:
                return ydl.extract_info(url, download=False)
    except Exception as e:
        raise HTTPException(400, f"Could not extract: {str(e)[:200]}")


@app.get("/")
def health():
    return {"status": "ok", "cookies_configured": load_cookies_text() is not None}


@app.get("/extract")
def extract(url: str, x_api_key: Optional[str] = Header(default=None)):
    check_key(x_api_key)
    check_url(url)
    info = get_info(url)

    formats = []
    for f in info.get("formats") or []:
        # Only plain http(s) files can be saved directly (skip HLS/DASH manifests)
        if not f.get("url") or f.get("protocol") not in ("https", "http"):
            continue
        formats.append({
            "format_id": f.get("format_id"),
            "url": f["url"],
            "ext": f.get("ext") or "mp4",
            "height": f.get("height"),
            "filesize": f.get("filesize") or f.get("filesize_approx"),
            "has_video": f.get("vcodec") not in (None, "none"),
            "has_audio": f.get("acodec") not in (None, "none"),
            "note": f.get("format_note"),
            "headers": f.get("http_headers", {}),
        })

    # Some sites return a single direct URL with no formats list
    if (
        not formats
        and info.get("url")
        and (info.get("protocol") in (None, "https", "http"))
    ):
        formats.append({
            "format_id": "single",
            "url": info["url"],
            "ext": info.get("ext") or "mp4",
            "height": info.get("height"),
            "filesize": info.get("filesize") or info.get("filesize_approx"),
            "has_video": True,
            "has_audio": True,
            "note": None,
            "headers": info.get("http_headers", {}),
        })

    return {
        "title": info.get("title"),
        "thumbnail": info.get("thumbnail"),
        "duration": info.get("duration"),
        "uploader": info.get("uploader"),
        # YouTube stream URLs are tied to the IP that extracted them, so the app
        # must download YouTube through this server (mode=file) instead of directly.
        "ip_locked": "youtube" in (info.get("extractor_key") or "").lower(),
        "formats": formats,
    }


@app.get("/download")
def download(
    background: BackgroundTasks,
    url: str,
    mode: str = "file",          # file | best | mp3
    format_id: Optional[str] = None,
    x_api_key: Optional[str] = Header(default=None),
):
    check_key(x_api_key)
    check_url(url)

    # ---- mode=file: stream one specific format through this server ----
    if mode == "file":
        info = get_info(url)
        fmt = next(
            (f for f in info.get("formats") or [] if f.get("format_id") == format_id and f.get("url")),
            None,
        )
        if fmt is None and format_id == "single" and info.get("url"):
            fmt = {"url": info["url"], "http_headers": info.get("http_headers", {})}
        if fmt is None:
            raise HTTPException(404, "Format not found")

        client, upstream = open_safe_stream(fmt["url"], fmt.get("http_headers", {}))
        if upstream.status_code >= 400:
            upstream.close()
            client.close()
            raise HTTPException(502, f"Source returned {upstream.status_code}")

        content_length_hdr = upstream.headers.get("content-length")
        if content_length_hdr and content_length_hdr.isdigit() and int(content_length_hdr) > MAX_FILESIZE:
            upstream.close()
            client.close()
            raise HTTPException(413, "File exceeds server size cap")

        def gen():
            sent = 0
            try:
                for chunk in upstream.iter_bytes(65536):
                    sent += len(chunk)
                    if sent > MAX_FILESIZE:
                        break
                    yield chunk
            finally:
                upstream.close()
                client.close()

        headers = {}
        if content_length_hdr:
            headers["Content-Length"] = content_length_hdr
        return StreamingResponse(
            gen(),
            media_type=upstream.headers.get("content-type", "application/octet-stream"),
            headers=headers,
        )

    # ---- mode=best / mp3: download + merge/convert on the server, then send the file ----
    if mode not in ("best", "mp3"):
        raise HTTPException(400, "Unknown mode")

    tmp = tempfile.mkdtemp()
    opts = {**BASE_OPTS, "outtmpl": os.path.join(tmp, "out.%(ext)s"), "max_filesize": MAX_FILESIZE}
    if mode == "mp3":
        opts.update({
            "format": "bestaudio/best",
            "postprocessors": [{"key": "FFmpegExtractAudio", "preferredcodec": "mp3", "preferredquality": "192"}],
        })
    else:
        opts.update({
            "format": "bv*[height<=1080]+ba/b[height<=1080]/b",
            "merge_output_format": "mp4",
        })

    try:
        with ydl_session(opts) as session_opts:
            with yt_dlp.YoutubeDL(session_opts) as ydl:
                ydl.download([url])
    except Exception as e:
        shutil.rmtree(tmp, ignore_errors=True)
        raise HTTPException(400, f"Download failed: {str(e)[:200]}")

    expected_ext = ".mp3" if mode == "mp3" else ".mp4"
    candidates = [
        name for name in os.listdir(tmp)
        if not name.endswith((".part", ".ytdl", ".temp"))
        and os.path.isfile(os.path.join(tmp, name))
    ]
    preferred = [name for name in candidates if name.lower().endswith(expected_ext)]
    chosen = preferred[0] if preferred else (candidates[0] if candidates else None)
    if not chosen:
        shutil.rmtree(tmp, ignore_errors=True)
        raise HTTPException(500, "No output file (file may exceed the size cap)")

    path = os.path.join(tmp, chosen)
    background.add_task(shutil.rmtree, tmp, True)
    return FileResponse(
        path,
        media_type="audio/mpeg" if mode == "mp3" else "video/mp4",
        filename="saverapp." + ("mp3" if mode == "mp3" else "mp4"),
    )
