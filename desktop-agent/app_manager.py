"""
Fiha Local Desktop Agent — Windows Application & Window Manager.
Opens, closes, switches, minimizes, maximizes, and discovers installed Windows apps
strictly through PermissionManager without arbitrary shell execution.
"""

from __future__ import annotations

import os
import shutil
import subprocess
import sys
from pathlib import Path
from typing import Any, Dict, List

import psutil

try:
    import pygetwindow as gw
except ImportError:
    gw = None  # type: ignore

from permissions import PermissionManager

KNOWN_WINDOWS_APPS: Dict[str, List[str]] = {
    "chrome": [
        r"C:\Program Files\Google\Chrome\Application\chrome.exe",
        r"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe",
        r"%LOCALAPPDATA%\Google\Chrome\Application\chrome.exe",
    ],
    "msedge": [
        r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
        r"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
    ],
    "firefox": [
        r"C:\Program Files\Mozilla Firefox\firefox.exe",
        r"C:\Program Files (x86)\Mozilla Firefox\firefox.exe",
    ],
    "notepad": ["notepad.exe"],
    "calculator": ["calc.exe"],
    "calc": ["calc.exe"],
    "mspaint": ["mspaint.exe"],
    "explorer": ["explorer.exe"],
    "winword": [
        r"C:\Program Files\Microsoft Office\root\Office16\WINWORD.EXE",
        r"C:\Program Files (x86)\Microsoft Office\root\Office16\WINWORD.EXE",
    ],
    "excel": [
        r"C:\Program Files\Microsoft Office\root\Office16\EXCEL.EXE",
        r"C:\Program Files (x86)\Microsoft Office\root\Office16\EXCEL.EXE",
    ],
    "powerpnt": [
        r"C:\Program Files\Microsoft Office\root\Office16\POWERPNT.EXE",
        r"C:\Program Files (x86)\Microsoft Office\root\Office16\POWERPNT.EXE",
    ],
    "code": [
        r"%LOCALAPPDATA%\Programs\Microsoft VS Code\Code.exe",
        r"C:\Program Files\Microsoft VS Code\Code.exe",
    ],
    "whatsapp": ["whatsapp:"],
    "spotify": [r"%APPDATA%\Spotify\Spotify.exe"],
    "vlc": [
        r"C:\Program Files\VideoLAN\VLC\vlc.exe",
        r"C:\Program Files (x86)\VideoLAN\VLC\vlc.exe",
    ],
}

FRIENDLY_ALIASES: Dict[str, str] = {
    "google chrome": "chrome",
    "microsoft edge": "msedge",
    "edge": "msedge",
    "microsoft word": "winword",
    "word": "winword",
    "microsoft excel": "excel",
    "powerpoint": "powerpnt",
    "vs code": "code",
    "visual studio code": "code",
    "whatsapp desktop": "whatsapp",
    "file explorer": "explorer",
    "paint": "mspaint",
    "calculator": "calc",
}


class AppManager:
    def __init__(self, permissions: PermissionManager) -> None:
        self.permissions = permissions

    def _normalize_key(self, raw_name: str) -> str:
        clean = raw_name.strip().lower()
        if clean.endswith(".exe"):
            clean = clean[:-4]
        return FRIENDLY_ALIASES.get(clean, clean)

    def _find_start_menu_shortcut(self, query: str) -> Path | None:
        roots = [
            Path(os.environ.get("PROGRAMDATA", r"C:\ProgramData"))
            / "Microsoft"
            / "Windows"
            / "Start Menu"
            / "Programs",
            Path(os.environ.get("APPDATA", ""))
            / "Microsoft"
            / "Windows"
            / "Start Menu"
            / "Programs",
        ]
        needle = query.strip().lower()
        for root in roots:
            if not root.exists():
                continue
            for lnk in root.rglob("*.lnk"):
                if needle in lnk.stem.lower():
                    return lnk
        return None

    def open_application(self, name: str) -> Dict[str, Any]:
        ok, reason = self.permissions.is_app_allowed(name)
        if not ok:
            raise PermissionError(reason)

        key = self._normalize_key(name)
        candidates = KNOWN_WINDOWS_APPS.get(key, [f"{key}.exe", key])

        for candidate in candidates:
            expanded = os.path.expandvars(candidate)
            if expanded.endswith(":") and sys.platform == "win32":
                os.startfile(expanded)  # type: ignore[attr-defined]
                return {"app": key, "target": expanded, "message": f"Opened {name}"}

            if os.path.isfile(expanded):
                subprocess.Popen([expanded], shell=False)
                return {"app": key, "target": expanded, "message": f"Opened {name}"}

            found_on_path = shutil.which(expanded)
            if found_on_path:
                subprocess.Popen([found_on_path], shell=False)
                return {"app": key, "target": found_on_path, "message": f"Opened {name}"}

        shortcut = self._find_start_menu_shortcut(name)
        if shortcut and sys.platform == "win32":
            os.startfile(str(shortcut))  # type: ignore[attr-defined]
            return {"app": key, "target": str(shortcut), "message": f"Opened {shortcut.stem}"}

        raise FileNotFoundError(
            f'Could not find installed application "{name}". Check that it is installed on this Windows PC.'
        )

    def close_application(self, name: str) -> Dict[str, Any]:
        ok, reason = self.permissions.is_app_allowed(name)
        if not ok:
            raise PermissionError(reason)

        key = self._normalize_key(name)
        closed_pids: List[int] = []
        for proc in psutil.process_iter(["pid", "name"]):
            try:
                pname = (proc.info.get("name") or "").lower()
                stem = pname[:-4] if pname.endswith(".exe") else pname
                if stem == key or key in stem:
                    proc.terminate()
                    closed_pids.append(proc.info["pid"])
            except (psutil.NoSuchProcess, psutil.AccessDenied):
                continue

        if not closed_pids:
            return {"app": key, "closedCount": 0, "message": f'No running "{name}" process found.'}

        return {
            "app": key,
            "closedCount": len(closed_pids),
            "message": f'Closed "{name}" ({len(closed_pids)} process(es))',
        }

    def list_running_apps(self) -> Dict[str, Any]:
        self.permissions.check_not_stopped()
        windows: List[Dict[str, Any]] = []
        if gw is not None:
            try:
                active = gw.getActiveWindow()
                active_title = getattr(active, "title", "") if active else ""
                for w in gw.getAllWindows():
                    title = (getattr(w, "title", "") or "").strip()
                    if not title:
                        continue
                    windows.append(
                        {
                            "title": title,
                            "active": title == active_title,
                            "minimized": bool(getattr(w, "isMinimized", False)),
                            "maximized": bool(getattr(w, "isMaximized", False)),
                        }
                    )
            except Exception:
                pass

        seen_procs: set[str] = set()
        processes: List[str] = []
        for proc in psutil.process_iter(["name"]):
            try:
                n = (proc.info.get("name") or "").strip()
                if n and n.lower() not in seen_procs:
                    seen_procs.add(n.lower())
                    processes.append(n)
            except Exception:
                continue

        return {
            "windows": windows[:30],
            "processCount": len(processes),
            "topProcesses": sorted(processes)[:40],
            "message": f"Found {len(windows)} open window(s)",
        }

    def switch_or_manage_window(self, query: str, action: str = "focus") -> Dict[str, Any]:
        self.permissions.check_not_stopped()
        if gw is None:
            raise RuntimeError("pygetwindow is required for window management.")
        needle = query.strip().lower()
        matches = [
            w for w in gw.getAllWindows() if (getattr(w, "title", "") or "").strip() and needle in w.title.lower()
        ]
        if not matches:
            raise LookupError(f'No open window found matching "{query}".')

        win = matches[0]
        act = action.strip().lower()
        if act == "minimize":
            win.minimize()
        elif act == "maximize":
            win.maximize()
        elif act == "restore":
            win.restore()
        else:
            if getattr(win, "isMinimized", False):
                win.restore()
            win.activate()

        return {"title": win.title, "action": act, "message": f'{act.capitalize()}d window "{win.title}"'}

    def search_installed_apps(self, query: str) -> Dict[str, Any]:
        self.permissions.check_not_stopped()
        needle = query.strip().lower()
        results: List[Dict[str, str]] = []
        seen: set[str] = set()

        roots = [
            Path(os.environ.get("PROGRAMDATA", r"C:\ProgramData"))
            / "Microsoft"
            / "Windows"
            / "Start Menu"
            / "Programs",
            Path(os.environ.get("APPDATA", ""))
            / "Microsoft"
            / "Windows"
            / "Start Menu"
            / "Programs",
        ]
        for root in roots:
            if not root.exists():
                continue
            for lnk in root.rglob("*.lnk"):
                if not needle or needle in lnk.stem.lower():
                    key = lnk.stem.lower()
                    if key not in seen:
                        seen.add(key)
                        results.append({"name": lnk.stem, "path": str(lnk)})
                if len(results) >= 30:
                    break

        return {
            "query": query,
            "count": len(results),
            "apps": results,
            "message": f'Found {len(results)} installed app(s) matching "{query}"',
        }
