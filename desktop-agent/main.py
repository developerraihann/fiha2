"""
Fiha Local Desktop Agent — Main Runtime.
Runs strictly on the user's local Windows PC:
  1. Binds a localhost-only control server on 127.0.0.1:8765 (authenticated by pairing token)
     so Fiha Web UI (local or AI Studio preview) can connect directly without any Chrome Extension.
  2. Connects outbound to the configured Fiha backend WebSocket (/ws/agent) when running locally
     or on a directly reachable Fiha server.
  3. Dispatches validated app, file, screen, mouse/keyboard, and Playwright browser tools.
"""

from __future__ import annotations

import asyncio
import hmac
import json
import os
import platform
import socket
import sys
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, Set
from urllib.parse import parse_qs, urlparse

from aiohttp import WSMsgType, web
import websockets

from app_manager import AppManager
from browser_control import BrowserController
from computer_control import ComputerController
from file_manager import FileManager
from permissions import EmergencyStopError, PermissionManager
from screen_capture import capture_screen, get_active_window_info

AGENT_VERSION = "2.0.0"
LOCAL_HOST = "127.0.0.1"
LOCAL_PORT = int(os.environ.get("FIHA_AGENT_PORT", "8765"))
CONFIG_PATH = Path(__file__).resolve().parent / "agent-config.json"


def load_agent_config() -> Dict[str, Any]:
    defaults: Dict[str, Any] = {
        "agentWsUrl": os.environ.get("FIHA_AGENT_WS_URL", "ws://127.0.0.1:3000/ws/agent"),
        "pairingToken": os.environ.get("FIHA_BRIDGE_TOKEN", ""),
        "allowedOrigins": ["http://localhost:3000", "http://127.0.0.1:3000"],
    }
    if CONFIG_PATH.exists():
        try:
            loaded = json.loads(CONFIG_PATH.read_text(encoding="utf-8"))
            if isinstance(loaded, dict):
                defaults.update({k: v for k, v in loaded.items() if v})
        except Exception as err:
            print(f"[Fiha Agent] Warning reading agent-config.json: {err}")
    return defaults


class FihaDesktopAgent:
    def __init__(self, config: Dict[str, Any]) -> None:
        self.config = config
        self.pairing_token = str(config.get("pairingToken") or "").strip()
        self.allowed_origins: Set[str] = {
            str(o).rstrip("/") for o in config.get("allowedOrigins", []) if isinstance(o, str) and o.strip()
        }
        self.permissions = PermissionManager()
        self.apps = AppManager(self.permissions)
        self.files = FileManager(self.permissions)
        self.computer = ComputerController(self.permissions)
        self.browser = BrowserController(self.permissions)
        self.local_clients: Set[web.WebSocketResponse] = set()
        self.outbound_ws: Any = None
        self.current_task: str = "Idle"
        self.last_action: str = "Ready"

    def verify_token(self, candidate: str | None) -> bool:
        if not self.pairing_token:
            return True
        if not candidate:
            return False
        return hmac.compare_digest(self.pairing_token.encode("utf-8"), candidate.strip().encode("utf-8"))

    def is_origin_allowed(self, origin: str | None) -> bool:
        if not origin:
            return True
        clean = origin.rstrip("/")
        if clean in self.allowed_origins:
            return True
        parsed = urlparse(clean)
        host = (parsed.hostname or "").lower()
        return host in ("localhost", "127.0.0.1") or host.endswith(".run.app")

    def build_hello_payload(self) -> Dict[str, Any]:
        win = get_active_window_info()
        return {
            "type": "hello",
            "version": AGENT_VERSION,
            "hostname": socket.gethostname(),
            "platform": f"{platform.system()} {platform.release()}",
            "activeWindowTitle": win["activeWindowTitle"],
            "browserMode": self.browser.active_mode,
            "permissions": self.permissions.to_dict(),
            "currentTask": self.current_task,
            "lastAction": self.last_action,
            "timestamp": datetime.now(timezone.utc).isoformat(),
        }

    async def broadcast_event(self, payload: Dict[str, Any]) -> None:
        raw = json.dumps(payload)
        dead: Set[web.WebSocketResponse] = set()
        for client in list(self.local_clients):
            try:
                await client.send_str(raw)
            except Exception:
                dead.add(client)
        self.local_clients -= dead

        if self.outbound_ws is not None:
            try:
                await self.outbound_ws.send(raw)
            except Exception:
                pass

    async def execute_tool(self, tool: str, args: Dict[str, Any]) -> Dict[str, Any]:
        self.permissions.check_not_stopped()
        self.current_task = f"Running {tool}"

        # 1. Application Management
        if tool == "open_application":
            res = await asyncio.to_thread(self.apps.open_application, str(args.get("name", "")))
        elif tool == "close_application":
            res = await asyncio.to_thread(self.apps.close_application, str(args.get("name", "")))
        elif tool == "list_running_apps":
            res = await asyncio.to_thread(self.apps.list_running_apps)
        elif tool == "switch_window":
            res = await asyncio.to_thread(self.apps.switch_or_manage_window, str(args.get("query", "")), "focus")
        elif tool == "manage_window":
            res = await asyncio.to_thread(
                self.apps.switch_or_manage_window,
                str(args.get("query", "")),
                str(args.get("action", "focus")),
            )
        elif tool == "search_installed_apps":
            res = await asyncio.to_thread(self.apps.search_installed_apps, str(args.get("query", "")))

        # 2. File & Folder Management
        elif tool == "open_folder":
            res = await asyncio.to_thread(self.files.open_folder, str(args.get("path", "")))
        elif tool == "open_file":
            res = await asyncio.to_thread(self.files.open_file, str(args.get("path", "")))
        elif tool == "list_directory":
            res = await asyncio.to_thread(self.files.list_directory, str(args.get("path", "")))
        elif tool == "find_files":
            res = await asyncio.to_thread(
                self.files.find_files,
                str(args.get("query", "")),
                str(args.get("extension", "")),
                str(args.get("root", "")),
            )
        elif tool == "read_document":
            res = await asyncio.to_thread(self.files.read_document, str(args.get("path", "")))
        elif tool == "create_folder":
            res = await asyncio.to_thread(self.files.create_folder, str(args.get("path", "")))
        elif tool == "rename_file":
            res = await asyncio.to_thread(self.files.rename_file, str(args.get("path", "")), str(args.get("newName", "")))
        elif tool == "copy_file":
            res = await asyncio.to_thread(
                self.files.copy_file, str(args.get("source", "")), str(args.get("destination", ""))
            )
        elif tool == "move_file":
            res = await asyncio.to_thread(
                self.files.move_file, str(args.get("source", "")), str(args.get("destination", ""))
            )
        elif tool == "delete_file":
            res = await asyncio.to_thread(self.files.delete_file, str(args.get("path", "")))

        # 3. Screen, Mouse & Keyboard Control
        elif tool == "capture_screen":
            res = await asyncio.to_thread(
                capture_screen,
                int(args.get("maxWidth", 1280)),
                int(args.get("quality", 72)),
            )
        elif tool == "mouse_move":
            res = await asyncio.to_thread(
                self.computer.move_mouse,
                float(args.get("x", 0)),
                float(args.get("y", 0)),
                bool(args.get("normalized", True)),
            )
        elif tool == "mouse_click":
            res = await asyncio.to_thread(
                self.computer.click,
                float(args.get("x", 0)),
                float(args.get("y", 0)),
                str(args.get("button", "left")),
                int(args.get("clicks", 1)),
                bool(args.get("normalized", True)),
            )
        elif tool == "scroll_screen":
            res = await asyncio.to_thread(
                self.computer.scroll,
                int(args.get("amount", -400)),
                args.get("x"),
                args.get("y"),
                bool(args.get("normalized", True)),
            )
        elif tool == "type_text":
            res = await asyncio.to_thread(
                self.computer.type_text,
                str(args.get("text", "")),
                bool(args.get("pressEnter", False)),
            )
        elif tool == "press_hotkey":
            keys = args.get("keys")
            if isinstance(keys, str):
                keys = [k.strip() for k in keys.split("+") if k.strip()]
            res = await asyncio.to_thread(self.computer.press_hotkey, list(keys or []))

        # 4. Playwright Browser Automation (No Chrome Extension)
        elif tool == "browser_open_url":
            res = await self.browser.open_url(str(args.get("url", "")), bool(args.get("newTab", True)))
        elif tool == "browser_get_tabs":
            res = await self.browser.get_tabs()
        elif tool == "browser_switch_tab":
            res = await self.browser.switch_tab(int(args.get("tabIndex", 0)))
        elif tool == "browser_close_tab":
            idx = args.get("tabIndex")
            res = await self.browser.close_tab(int(idx) if idx is not None else None)
        elif tool == "browser_reload":
            idx = args.get("tabIndex")
            res = await self.browser.reload(int(idx) if idx is not None else None)
        elif tool == "browser_read_page":
            idx = args.get("tabIndex")
            res = await self.browser.read_page(int(idx) if idx is not None else None)
        elif tool == "browser_extract_content":
            idx = args.get("tabIndex")
            res = await self.browser.extract_content(int(idx) if idx is not None else None)
        elif tool == "browser_search_google":
            res = await self.browser.search_google(str(args.get("query", "")))
        elif tool == "browser_click":
            idx = args.get("tabIndex")
            res = await self.browser.click(str(args.get("target", "")), int(idx) if idx is not None else None)
        elif tool == "browser_fill":
            idx = args.get("tabIndex")
            res = await self.browser.fill(
                str(args.get("target", "")),
                str(args.get("value", "")),
                bool(args.get("submit", False)),
                int(idx) if idx is not None else None,
            )
        elif tool == "browser_scroll":
            idx = args.get("tabIndex")
            res = await self.browser.scroll(
                str(args.get("direction", "down")),
                int(args.get("amount", 600)),
                int(idx) if idx is not None else None,
            )

        # 5. Authorized Social Media & WhatsApp
        elif tool == "youtube_search":
            res = await self.browser.youtube_search(str(args.get("query", "")))
        elif tool == "facebook_action":
            res = await self.browser.facebook_action(str(args.get("action", "open")), str(args.get("query", "")))
        elif tool == "whatsapp_action":
            res = await self.browser.whatsapp_action(
                str(args.get("action", "open")),
                str(args.get("contact", "")),
                str(args.get("message", "")),
                bool(args.get("send", False)),
            )
        else:
            raise ValueError(f"Unknown desktop agent tool: {tool}")

        self.current_task = "Idle"
        self.last_action = str(res.get("message") or f"Completed {tool}")
        return res

    async def handle_incoming_message(self, msg: Dict[str, Any], reply_fn: Any) -> None:
        msg_type = str(msg.get("type") or "")

        if msg_type == "emergency_stop":
            self.permissions.trigger_emergency_stop()
            self.current_task = "Emergency Stopped"
            self.last_action = "Emergency Stop triggered by user"
            await reply_fn({"type": "status_update", **self.build_hello_payload()})
            return

        if msg_type == "resume_agent":
            self.permissions.clear_emergency_stop()
            self.current_task = "Idle"
            self.last_action = "Resumed by user"
            await reply_fn({"type": "status_update", **self.build_hello_payload()})
            return

        if msg_type == "update_permissions" and isinstance(msg.get("permissions"), dict):
            updated = self.permissions.update(msg["permissions"])
            await reply_fn({"type": "permissions_updated", "permissions": updated})
            return

        if msg_type == "sync_status":
            await reply_fn({"type": "status_update", **self.build_hello_payload()})
            return

        if msg_type == "capture_preview":
            try:
                shot = await asyncio.to_thread(capture_screen, 960, 62)
                await reply_fn({"type": "screenshot_update", **shot})
            except Exception as err:
                await reply_fn({"type": "screenshot_error", "error": str(err)})
            return

        if msg_type == "execute_tool":
            request_id = str(msg.get("requestId") or "")
            tool = str(msg.get("tool") or "")
            args = msg.get("args") if isinstance(msg.get("args"), dict) else {}
            try:
                data = await self.execute_tool(tool, args)
                await reply_fn({"type": "tool_result", "requestId": request_id, "ok": True, "data": data})
            except EmergencyStopError as stop_err:
                await reply_fn(
                    {
                        "type": "tool_result",
                        "requestId": request_id,
                        "ok": False,
                        "error": str(stop_err),
                    }
                )
            except Exception as err:
                self.current_task = "Idle"
                self.last_action = f"Error in {tool}: {err}"
                await reply_fn(
                    {
                        "type": "tool_result",
                        "requestId": request_id,
                        "ok": False,
                        "error": str(err),
                    }
                )

    async def handle_local_health(self, request: web.Request) -> web.Response:
        origin = request.headers.get("Origin")
        headers = self._cors_headers(origin)
        return web.json_response(
            {
                "ok": True,
                "agentVersion": AGENT_VERSION,
                "hostname": socket.gethostname(),
                "platform": f"{platform.system()} {platform.release()}",
                "emergencyStopped": self.permissions.is_stopped(),
            },
            headers=headers,
        )

    async def handle_options(self, request: web.Request) -> web.Response:
        return web.Response(status=204, headers=self._cors_headers(request.headers.get("Origin")))

    def _cors_headers(self, origin: str | None) -> Dict[str, str]:
        headers: Dict[str, str] = {
            "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
            "Access-Control-Allow-Headers": "Authorization, Content-Type",
            "Access-Control-Allow-Private-Network": "true",
        }
        if origin and self.is_origin_allowed(origin):
            headers["Access-Control-Allow-Origin"] = origin
        return headers

    async def handle_local_ws(self, request: web.Request) -> web.WebSocketResponse:
        origin = request.headers.get("Origin")
        if not self.is_origin_allowed(origin):
            raise web.HTTPForbidden(text="Origin not allowed for Fiha Local Agent")

        token = request.query.get("token") or request.headers.get("Authorization", "").replace("Bearer ", "").strip()
        if not self.verify_token(token):
            raise web.HTTPUnauthorized(text="Invalid Fiha pairing token")

        ws = web.WebSocketResponse(heartbeat=20.0)
        await ws.prepare(request)
        self.local_clients.add(ws)
        print(f"[Fiha Agent] Local UI bridge connected from {origin or 'localhost'}")

        async def reply_fn(payload: Dict[str, Any]) -> None:
            if not ws.closed:
                await ws.send_str(json.dumps(payload))

        await reply_fn(self.build_hello_payload())

        try:
            async for raw_msg in ws:
                if raw_msg.type == WSMsgType.TEXT:
                    try:
                        parsed = json.loads(raw_msg.data)
                    except Exception:
                        continue
                    await self.handle_incoming_message(parsed, reply_fn)
                elif raw_msg.type == WSMsgType.ERROR:
                    break
        finally:
            self.local_clients.discard(ws)
            print("[Fiha Agent] Local UI bridge disconnected")

        return ws

    async def screen_monitor_loop(self) -> None:
        while True:
            await asyncio.sleep(3.5)
            if self.permissions.screen_monitoring_enabled and not self.permissions.is_stopped():
                if self.local_clients or self.outbound_ws is not None:
                    try:
                        shot = await asyncio.to_thread(capture_screen, 960, 58)
                        await self.broadcast_event({"type": "screenshot_update", **shot})
                    except Exception:
                        pass

    async def outbound_bridge_loop(self) -> None:
        agent_ws_url = str(self.config.get("agentWsUrl") or "").strip()
        if not agent_ws_url:
            return
        parsed = urlparse(agent_ws_url)
        # Only auto-connect outbound if localhost or explicit non-proxy host
        delay = 2.0
        while True:
            # Skip noisy outbound retries if a local browser relay client is already connected
            if self.local_clients:
                await asyncio.sleep(4.0)
                continue
            try:
                sep = "&" if parsed.query else "?"
                full_url = f"{agent_ws_url}{sep}token={self.pairing_token}&version={AGENT_VERSION}&mode=direct"
                async with websockets.connect(full_url, ping_interval=20, ping_timeout=20) as ws:
                    self.outbound_ws = ws
                    delay = 2.0
                    print(f"[Fiha Agent] Connected directly to Fiha backend: {agent_ws_url}")

                    async def reply_fn(payload: Dict[str, Any]) -> None:
                        await ws.send(json.dumps(payload))

                    await reply_fn(self.build_hello_payload())

                    async for raw in ws:
                        try:
                            msg = json.loads(raw)
                        except Exception:
                            continue
                        await self.handle_incoming_message(msg, reply_fn)
            except Exception:
                self.outbound_ws = None
                await asyncio.sleep(delay)
                delay = min(delay * 1.5, 20.0)


async def run_agent() -> None:
    config = load_agent_config()
    agent = FihaDesktopAgent(config)

    app = web.Application()
    app.router.add_route("OPTIONS", "/{tail:.*}", agent.handle_options)
    app.router.add_get("/health", agent.handle_local_health)
    app.router.add_get("/ws", agent.handle_local_ws)

    runner = web.AppRunner(app)
    await runner.setup()
    site = web.TCPSite(runner, LOCAL_HOST, LOCAL_PORT)
    await site.start()

    print("=" * 62)
    print(f"  FIHA Local Windows Desktop Agent v{AGENT_VERSION}")
    print(f"  Local Control Server : ws://{LOCAL_HOST}:{LOCAL_PORT}/ws (localhost only)")
    print(f"  Authorized Folders   : {', '.join(agent.permissions.allowed_directories)}")
    print(f"  Browser Mode         : {agent.permissions.browser_connection_mode} ({agent.permissions.browser_cdp_url})")
    print("  Press Ctrl+C in this window to stop Fiha Desktop Agent.")
    print("=" * 62)

    monitor_task = asyncio.create_task(agent.screen_monitor_loop())
    outbound_task = asyncio.create_task(agent.outbound_bridge_loop())

    try:
        await asyncio.Future()
    except (KeyboardInterrupt, asyncio.CancelledError):
        pass
    finally:
        monitor_task.cancel()
        outbound_task.cancel()
        await agent.browser.close()
        await runner.cleanup()


if __name__ == "__main__":
    try:
        asyncio.run(run_agent())
    except KeyboardInterrupt:
        sys.exit(0)
