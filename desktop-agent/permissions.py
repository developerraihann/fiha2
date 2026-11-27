"""
Fiha Local Desktop Agent — Permission & Safety Controller.
Enforces directory confinement, app allow/block lists, sensitive-action gates,
and instant emergency-stop interruption. Never allows unrestricted shell execution.
"""

from __future__ import annotations

import json
import os
import threading
from pathlib import Path
from typing import Any, Dict, List

DEFAULT_ALLOWED_APPS = [
    "chrome",
    "msedge",
    "firefox",
    "notepad",
    "calculator",
    "calc",
    "explorer",
    "mspaint",
    "whatsapp",
    "winword",
    "excel",
    "powerpnt",
    "code",
    "vlc",
    "spotify",
    "snippingtool",
    "onenote",
    "outlook",
]

DEFAULT_BLOCKED_APPS = [
    "cmd",
    "cmd.exe",
    "powershell",
    "powershell.exe",
    "pwsh",
    "pwsh.exe",
    "regedit",
    "regedit.exe",
    "diskpart",
    "diskpart.exe",
    "format",
    "format.com",
    "bcdedit",
    "netsh",
    "taskkill",
    "wmic",
]

SENSITIVE_FILENAME_KEYWORDS = (
    ".env",
    "id_rsa",
    "id_ed25519",
    "credentials",
    "cookies",
    "login data",
    "wallet.dat",
    "secrets",
    "private_key",
)


def default_user_directories() -> List[str]:
    home = Path.home()
    candidates = [
        home / "Desktop",
        home / "Downloads",
        home / "Documents",
        home / "Pictures",
        home / "Videos",
        home / "Music",
    ]
    existing = [str(p.resolve()) for p in candidates if p.exists()]
    return existing or [str(home.resolve())]


class EmergencyStopError(RuntimeError):
    """Raised immediately when the user triggers Emergency Stop."""


class PermissionManager:
    def __init__(self, config_path: Path | None = None) -> None:
        self._lock = threading.RLock()
        self._stopped = threading.Event()
        self.config_path = config_path or (Path(__file__).resolve().parent / "permissions.json")
        self.allowed_apps: List[str] = list(DEFAULT_ALLOWED_APPS)
        self.blocked_apps: List[str] = list(DEFAULT_BLOCKED_APPS)
        self.allowed_directories: List[str] = default_user_directories()
        self.browser_automation_enabled: bool = True
        self.browser_connection_mode: str = "cdp"  # "cdp" | "persistent_profile"
        self.browser_cdp_url: str = "http://127.0.0.1:9222"
        self.screen_monitoring_enabled: bool = False
        self.confirm_sensitive_actions: bool = True
        self.load()

    def load(self) -> None:
        with self._lock:
            if not self.config_path.exists():
                self.save()
                return
            try:
                data = json.loads(self.config_path.read_text(encoding="utf-8"))
                self._apply_dict(data)
            except Exception:
                pass

    def save(self) -> None:
        with self._lock:
            payload = self.to_dict()
            try:
                self.config_path.write_text(json.dumps(payload, indent=2), encoding="utf-8")
            except Exception:
                pass

    def _apply_dict(self, data: Dict[str, Any]) -> None:
        if isinstance(data.get("allowedApps"), list):
            self.allowed_apps = [str(x).strip().lower() for x in data["allowedApps"] if str(x).strip()]
        if isinstance(data.get("blockedApps"), list):
            blocked = {str(x).strip().lower() for x in data["blockedApps"] if str(x).strip()}
            blocked.update(DEFAULT_BLOCKED_APPS)
            self.blocked_apps = sorted(blocked)
        if isinstance(data.get("allowedDirectories"), list) and data["allowedDirectories"]:
            resolved: List[str] = []
            for d in data["allowedDirectories"]:
                s = str(d).strip()
                if s:
                    resolved.append(str(Path(os.path.expandvars(os.path.expanduser(s))).resolve()))
            if resolved:
                self.allowed_directories = resolved
        if isinstance(data.get("browserAutomationEnabled"), bool):
            self.browser_automation_enabled = data["browserAutomationEnabled"]
        if data.get("browserConnectionMode") in ("cdp", "persistent_profile"):
            self.browser_connection_mode = str(data["browserConnectionMode"])
        if isinstance(data.get("browserCdpUrl"), str) and data["browserCdpUrl"].startswith("http://127.0.0.1:"):
            self.browser_cdp_url = data["browserCdpUrl"].strip()
        if isinstance(data.get("screenMonitoringEnabled"), bool):
            self.screen_monitoring_enabled = data["screenMonitoringEnabled"]
        if isinstance(data.get("confirmSensitiveActions"), bool):
            self.confirm_sensitive_actions = data["confirmSensitiveActions"]

    def update(self, patch: Dict[str, Any]) -> Dict[str, Any]:
        with self._lock:
            self._apply_dict(patch)
            self.save()
            return self.to_dict()

    def to_dict(self) -> Dict[str, Any]:
        with self._lock:
            return {
                "allowedApps": list(self.allowed_apps),
                "blockedApps": list(self.blocked_apps),
                "allowedDirectories": list(self.allowed_directories),
                "browserAutomationEnabled": self.browser_automation_enabled,
                "browserConnectionMode": self.browser_connection_mode,
                "browserCdpUrl": self.browser_cdp_url,
                "screenMonitoringEnabled": self.screen_monitoring_enabled,
                "confirmSensitiveActions": self.confirm_sensitive_actions,
                "emergencyStopped": self._stopped.is_set(),
            }

    # Emergency Stop Controls
    def trigger_emergency_stop(self) -> None:
        self._stopped.set()

    def clear_emergency_stop(self) -> None:
        self._stopped.clear()

    def is_stopped(self) -> bool:
        return self._stopped.is_set()

    def check_not_stopped(self) -> None:
        if self._stopped.is_set():
            raise EmergencyStopError("Emergency Stop is active. Resume Fiha in Computer Activity to continue.")

    # Application Guard
    def is_app_allowed(self, app_name: str) -> tuple[bool, str]:
        self.check_not_stopped()
        clean = app_name.strip().lower()
        stem = clean[:-4] if clean.endswith(".exe") else clean
        if not clean:
            return False, "Application name cannot be empty."
        if clean in self.blocked_apps or stem in self.blocked_apps:
            return False, f'Blocked for safety: "{app_name}" is on the blocked applications list.'
        if self.allowed_apps and (clean not in self.allowed_apps and stem not in self.allowed_apps):
            # Allow partial match against allowed friendly names (e.g. "microsoft word" -> "winword")
            aliases = {
                "google chrome": "chrome",
                "microsoft edge": "msedge",
                "microsoft word": "winword",
                "word": "winword",
                "microsoft excel": "excel",
                "powerpoint": "powerpnt",
                "vs code": "code",
                "visual studio code": "code",
                "whatsapp desktop": "whatsapp",
                "file explorer": "explorer",
                "paint": "mspaint",
            }
            mapped = aliases.get(clean)
            if not (mapped and mapped in self.allowed_apps):
                return (
                    False,
                    f'"{app_name}" is not in your Allowed Applications list. Add it in Computer Activity → Permissions if you want Fiha to control it.',
                )
        return True, "ok"

    # Strict Path Confinement Guard
    def resolve_authorized_path(self, raw_path: str, must_exist: bool = False) -> Path:
        self.check_not_stopped()
        if not raw_path or not isinstance(raw_path, str):
            raise ValueError("A valid file or folder path is required.")

        shortcut = raw_path.strip().lower()
        home = Path.home()
        shortcut_map = {
            "desktop": home / "Desktop",
            "downloads": home / "Downloads",
            "download": home / "Downloads",
            "documents": home / "Documents",
            "document": home / "Documents",
            "pictures": home / "Pictures",
            "videos": home / "Videos",
            "music": home / "Music",
            "whatsapp documents": home / "Documents" / "WhatsApp",
        }
        if shortcut in shortcut_map:
            target = shortcut_map[shortcut].resolve()
        else:
            expanded = os.path.expandvars(os.path.expanduser(raw_path.strip()))
            p = Path(expanded)
            if not p.is_absolute():
                # Resolve relative shortcuts like "Desktop/Fiha" against user home
                p = home / p
            target = p.resolve()

        # Block sensitive system/credential filenames
        lower_full = str(target).lower()
        for kw in SENSITIVE_FILENAME_KEYWORDS:
            if kw in target.name.lower() or f"\\{kw}\\" in lower_full or f"/{kw}/" in lower_full:
                raise PermissionError(f'Safety block: Access to sensitive file "{target.name}" is restricted.')

        # Verify resolved path stays strictly inside one of the authorized directories
        authorized = False
        for allowed in self.allowed_directories:
            base = Path(allowed).resolve()
            try:
                common = os.path.commonpath([str(base), str(target)])
                if Path(common) == base:
                    authorized = True
                    break
            except ValueError:
                continue

        if not authorized:
            raise PermissionError(
                f'Path "{target}" is outside your authorized folders ({", ".join(self.allowed_directories)}).'
            )

        if must_exist and not target.exists():
            raise FileNotFoundError(f'Path does not exist: "{target}"')

        return target
