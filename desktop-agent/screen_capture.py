"""
Fiha Local Desktop Agent — Screen Capture Module.
Captures the primary Windows monitor using mss + Pillow and returns
a resized base64 JPEG plus native dimensions and active window metadata.
"""

from __future__ import annotations

import base64
import io
from typing import Any, Dict

from PIL import Image

try:
    import mss
except ImportError:
    mss = None  # type: ignore

try:
    import pygetwindow as gw
except ImportError:
    gw = None  # type: ignore


def get_active_window_info() -> Dict[str, str]:
    title = ""
    if gw is not None:
        try:
            win = gw.getActiveWindow()
            if win and getattr(win, "title", None):
                title = str(win.title).strip()
        except Exception:
            pass
    return {"activeWindowTitle": title}


def capture_screen(max_width: int = 1280, quality: int = 72) -> Dict[str, Any]:
    if mss is None:
        raise RuntimeError("mss is not installed. Run pip install -r installer/requirements.txt")

    with mss.mss() as sct:
        monitor = sct.monitors[1] if len(sct.monitors) > 1 else sct.monitors[0]
        raw = sct.grab(monitor)
        img = Image.frombytes("RGB", raw.size, raw.bgra, "raw", "BGRX")
        native_w, native_h = img.size

    if native_w > max_width:
        ratio = max_width / float(native_w)
        resized = img.resize((max_width, max(1, int(native_h * ratio))), Image.Resampling.LANCZOS)
    else:
        resized = img

    buf = io.BytesIO()
    resized.save(buf, format="JPEG", quality=quality, optimize=True)
    b64 = base64.b64encode(buf.getvalue()).decode("ascii")
    win_info = get_active_window_info()

    return {
        "mimeType": "image/jpeg",
        "imageBase64": b64,
        "width": native_w,
        "height": native_h,
        "previewWidth": resized.size[0],
        "previewHeight": resized.size[1],
        "activeWindowTitle": win_info["activeWindowTitle"],
        "message": f"Captured {native_w}x{native_h} screen ({win_info['activeWindowTitle'] or 'Desktop'})",
    }
