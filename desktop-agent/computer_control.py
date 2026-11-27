"""
Fiha Local Desktop Agent — Screen, Mouse & Keyboard Controller.
Uses PyAutoGUI with FAILSAFE enabled and Emergency Stop verification
before every action. Supports normalized 0..1000 coordinates for Gemini Vision.
"""

from __future__ import annotations

from typing import Any, Dict, List

from permissions import PermissionManager

try:
    import pyautogui

    pyautogui.FAILSAFE = True
    pyautogui.PAUSE = 0.08
except ImportError:
    pyautogui = None  # type: ignore

BLOCKED_HOTKEYS = {
    ("alt", "f4"),
    ("ctrl", "alt", "delete"),
    ("win", "r"),
}


class ComputerController:
    def __init__(self, permissions: PermissionManager) -> None:
        self.permissions = permissions

    def _require_gui(self) -> Any:
        self.permissions.check_not_stopped()
        if pyautogui is None:
            raise RuntimeError("pyautogui is not installed. Run pip install -r installer/requirements.txt")
        return pyautogui

    def _resolve_coords(self, x: float, y: float, normalized: bool = True) -> tuple[int, int]:
        gui = self._require_gui()
        screen_w, screen_h = gui.size()
        if normalized:
            px = int(max(0.0, min(1000.0, float(x))) / 1000.0 * (screen_w - 1))
            py = int(max(0.0, min(1000.0, float(y))) / 1000.0 * (screen_h - 1))
            return px, py
        return int(max(0, min(screen_w - 1, int(x)))), int(max(0, min(screen_h - 1, int(y))))

    def move_mouse(self, x: float, y: float, normalized: bool = True) -> Dict[str, Any]:
        gui = self._require_gui()
        px, py = self._resolve_coords(x, y, normalized)
        gui.moveTo(px, py, duration=0.18)
        return {"x": px, "y": py, "message": f"Moved mouse to ({px}, {py})"}

    def click(
        self,
        x: float,
        y: float,
        button: str = "left",
        clicks: int = 1,
        normalized: bool = True,
    ) -> Dict[str, Any]:
        gui = self._require_gui()
        btn = button.lower() if button.lower() in {"left", "right", "middle"} else "left"
        cnt = 2 if int(clicks) >= 2 else 1
        px, py = self._resolve_coords(x, y, normalized)
        gui.moveTo(px, py, duration=0.15)
        self.permissions.check_not_stopped()
        gui.click(x=px, y=py, button=btn, clicks=cnt)
        label = "Double-clicked" if cnt == 2 else ("Right-clicked" if btn == "right" else "Clicked")
        return {"x": px, "y": py, "button": btn, "clicks": cnt, "message": f"{label} at ({px}, {py})"}

    def scroll(self, amount: int = -400, x: float | None = None, y: float | None = None, normalized: bool = True) -> Dict[str, Any]:
        gui = self._require_gui()
        if x is not None and y is not None:
            px, py = self._resolve_coords(x, y, normalized)
            gui.moveTo(px, py, duration=0.1)
        clamped = max(-2500, min(2500, int(amount)))
        gui.scroll(clamped)
        return {"amount": clamped, "message": f"Scrolled {'up' if clamped > 0 else 'down'} ({clamped})"}

    def type_text(self, text: str, press_enter: bool = False) -> Dict[str, Any]:
        gui = self._require_gui()
        clean = str(text or "")
        if not clean:
            raise ValueError("Text to type cannot be empty.")
        gui.write(clean, interval=0.02)
        if press_enter:
            self.permissions.check_not_stopped()
            gui.press("enter")
        return {
            "length": len(clean),
            "pressEnter": bool(press_enter),
            "message": f"Typed {len(clean)} character(s)" + (" and pressed Enter" if press_enter else ""),
        }

    def press_hotkey(self, keys: List[str]) -> Dict[str, Any]:
        gui = self._require_gui()
        cleaned = [str(k).strip().lower() for k in keys if str(k).strip()]
        if not cleaned or len(cleaned) > 4:
            raise ValueError("Provide 1 to 4 valid key names (e.g. ['ctrl', 'c'] or ['enter']).")
        if tuple(cleaned) in BLOCKED_HOTKEYS:
            raise PermissionError(f"Blocked safety shortcut: {'+'.join(cleaned)}")
        if len(cleaned) == 1:
            gui.press(cleaned[0])
        else:
            gui.hotkey(*cleaned)
        combo = "+".join(cleaned)
        return {"keys": cleaned, "message": f"Pressed {combo}"}
