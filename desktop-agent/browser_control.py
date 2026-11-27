"""
Fiha Local Desktop Agent — Playwright Browser Automation (NO Chrome Extension).
Connects to the user's existing logged-in Chrome via CDP (http://127.0.0.1:9222)
or falls back cleanly to a dedicated persistent Fiha browser profile so normal
Chrome user data is never overwritten.
"""

from __future__ import annotations

import os
import re
from pathlib import Path
from typing import Any, Dict, List
from urllib.parse import quote_plus, urlparse

from permissions import PermissionManager

try:
    from playwright.async_api import Browser, BrowserContext, Page, Playwright, async_playwright
except ImportError:
    async_playwright = None  # type: ignore
    Browser = BrowserContext = Page = Playwright = Any  # type: ignore

SENSITIVE_FIELD_RE = re.compile(r"password|passwd|cvv|cvc|credit|card.?num|otp|pin\b|ssn|secret", re.I)


def validate_http_url(raw: str) -> str:
    trimmed = (raw or "").strip()
    if not trimmed:
        raise ValueError("URL cannot be empty.")
    if not re.match(r"^https?://", trimmed, re.I):
        trimmed = "https://" + trimmed
    parsed = urlparse(trimmed)
    if parsed.scheme not in ("http", "https"):
        raise ValueError(f"Blocked URL protocol: {parsed.scheme}")
    return trimmed


class BrowserController:
    def __init__(self, permissions: PermissionManager) -> None:
        self.permissions = permissions
        self._pw: Playwright | None = None
        self._browser: Browser | None = None
        self._context: BrowserContext | None = None
        self.active_mode: str = "disconnected"  # "cdp" | "persistent_profile" | "disconnected"
        self.last_note: str = ""

    async def _ensure_context(self) -> BrowserContext:
        self.permissions.check_not_stopped()
        if not self.permissions.browser_automation_enabled:
            raise PermissionError("Browser automation is paused in Fiha Permissions.")
        if async_playwright is None:
            raise RuntimeError(
                "Playwright is not installed. Run pip install playwright && playwright install chromium"
            )

        if self._context is not None:
            try:
                _ = self._context.pages
                return self._context
            except Exception:
                self._context = None
                self._browser = None

        if self._pw is None:
            self._pw = await async_playwright().start()

        # Mode 1: Attach to existing logged-in Chrome session over CDP (port 9222)
        if self.permissions.browser_connection_mode == "cdp":
            try:
                self._browser = await self._pw.chromium.connect_over_cdp(self.permissions.browser_cdp_url)
                contexts = self._browser.contexts
                self._context = contexts[0] if contexts else await self._browser.new_context()
                self.active_mode = "cdp"
                self.last_note = f"Attached to existing Chrome session ({self.permissions.browser_cdp_url})"
                return self._context
            except Exception as cdp_err:
                self.last_note = (
                    f"Existing Chrome CDP not detected at {self.permissions.browser_cdp_url}; "
                    f"using dedicated persistent Fiha Chrome profile ({cdp_err})"
                )

        # Mode 2: Dedicated persistent Chrome profile (never replaces user's default Chrome profile)
        profile_dir = Path(os.environ.get("LOCALAPPDATA", str(Path.home()))) / "Fiha" / "chrome-profile"
        profile_dir.mkdir(parents=True, exist_ok=True)
        try:
            self._context = await self._pw.chromium.launch_persistent_context(
                user_data_dir=str(profile_dir),
                channel="chrome",
                headless=False,
                viewport=None,
            )
        except Exception:
            self._context = await self._pw.chromium.launch_persistent_context(
                user_data_dir=str(profile_dir),
                headless=False,
                viewport=None,
            )
        self.active_mode = "persistent_profile"
        return self._context

    async def _get_active_page(self, tab_index: int | None = None) -> Page:
        ctx = await self._ensure_context()
        pages = [p for p in ctx.pages if not p.is_closed()]
        if not pages:
            return await ctx.new_page()
        if isinstance(tab_index, int) and 0 <= tab_index < len(pages):
            return pages[tab_index]
        return pages[-1]

    async def get_tabs(self) -> Dict[str, Any]:
        ctx = await self._ensure_context()
        pages = [p for p in ctx.pages if not p.is_closed()]
        tabs: List[Dict[str, Any]] = []
        for idx, p in enumerate(pages):
            try:
                title = await p.title()
            except Exception:
                title = "Untitled"
            tabs.append(
                {
                    "id": idx,
                    "title": title or "Untitled",
                    "url": p.url or "",
                    "active": idx == len(pages) - 1,
                }
            )
        return {
            "count": len(tabs),
            "tabs": tabs,
            "browserMode": self.active_mode,
            "note": self.last_note,
            "message": f"{len(tabs)} open browser tab(s)",
        }

    async def open_url(self, url: str, new_tab: bool = True) -> Dict[str, Any]:
        safe_url = validate_http_url(url)
        ctx = await self._ensure_context()
        page = await ctx.new_page() if new_tab else await self._get_active_page()
        await page.goto(safe_url, wait_until="domcontentloaded", timeout=25000)
        await page.bring_to_front()
        title = await page.title()
        tabs_info = await self.get_tabs()
        return {
            "url": page.url,
            "title": title,
            "tabs": tabs_info["tabs"],
            "browserMode": self.active_mode,
            "message": f'Opened "{title or safe_url}"',
        }

    async def switch_tab(self, tab_index: int) -> Dict[str, Any]:
        page = await self._get_active_page(tab_index)
        await page.bring_to_front()
        title = await page.title()
        return {"id": tab_index, "title": title, "url": page.url, "message": f'Switched to "{title}"'}

    async def close_tab(self, tab_index: int | None = None) -> Dict[str, Any]:
        page = await self._get_active_page(tab_index)
        title = await page.title()
        await page.close()
        tabs_info = await self.get_tabs()
        return {"closedTitle": title, "tabs": tabs_info["tabs"], "message": f'Closed tab "{title}"'}

    async def reload(self, tab_index: int | None = None) -> Dict[str, Any]:
        page = await self._get_active_page(tab_index)
        await page.reload(wait_until="domcontentloaded", timeout=25000)
        return {"title": await page.title(), "url": page.url, "message": f'Reloaded "{page.url}"'}

    async def read_page(self, tab_index: int | None = None) -> Dict[str, Any]:
        page = await self._get_active_page(tab_index)
        title = await page.title()
        text = await page.evaluate(
            """() => {
                const main = document.querySelector('main, article, [role="main"]') || document.body;
                return (main?.innerText || document.body?.innerText || '').replace(/\\n{3,}/g, '\\n\\n').trim().slice(0, 12000);
            }"""
        )
        return {
            "title": title,
            "url": page.url,
            "content": text,
            "message": f'Read webpage "{title}"',
        }

    async def extract_content(self, tab_index: int | None = None) -> Dict[str, Any]:
        page = await self._get_active_page(tab_index)
        title = await page.title()
        extracted = await page.evaluate(
            """() => {
                const headings = Array.from(document.querySelectorAll('h1,h2,h3'))
                  .slice(0, 25).map(h => ({ level: h.tagName, text: (h.innerText || '').trim().slice(0, 150) }))
                  .filter(h => h.text);
                const links = Array.from(document.querySelectorAll('a[href]'))
                  .slice(0, 35).map(a => ({ text: (a.innerText || a.getAttribute('aria-label') || '').trim().slice(0, 100), href: a.href }))
                  .filter(l => l.text && /^https?:\\/\\//i.test(l.href));
                const textPreview = (document.body?.innerText || '').trim().slice(0, 6000);
                return { headings, links, textPreview };
            }"""
        )
        return {
            "title": title,
            "url": page.url,
            **extracted,
            "message": f'Extracted headings & links from "{title}"',
        }

    async def search_google(self, query: str) -> Dict[str, Any]:
        url = f"https://www.google.com/search?q={quote_plus(query.strip())}"
        res = await self.open_url(url, new_tab=True)
        content = await self.read_page()
        return {
            "query": query,
            "url": res["url"],
            "title": res["title"],
            "snippet": content["content"][:4000],
            "tabs": res["tabs"],
            "message": f'Searched Google for "{query}"',
        }

    async def click(self, target: str, tab_index: int | None = None) -> Dict[str, Any]:
        page = await self._get_active_page(tab_index)
        clean = target.strip()
        if not clean:
            raise ValueError("Click target is required.")

        for locator in (
            page.get_by_role("button", name=clean, exact=False).first,
            page.get_by_role("link", name=clean, exact=False).first,
            page.get_by_text(clean, exact=False).first,
            page.locator(clean).first,
        ):
            try:
                if await locator.is_visible(timeout=1500):
                    await locator.click(timeout=5000)
                    return {"clicked": clean, "url": page.url, "message": f'Clicked "{clean}"'}
            except Exception:
                continue

        raise LookupError(f'Could not find a visible button or link matching "{clean}".')

    async def fill(self, target: str, value: str, submit: bool = False, tab_index: int | None = None) -> Dict[str, Any]:
        if SENSITIVE_FIELD_RE.search(target):
            raise PermissionError("Safety block: Fiha does not fill password, OTP, or payment fields.")
        page = await self._get_active_page(tab_index)
        clean = target.strip()

        for locator in (
            page.get_by_label(clean, exact=False).first,
            page.get_by_placeholder(clean, exact=False).first,
            page.get_by_role("textbox", name=clean, exact=False).first,
            page.locator(clean).first,
        ):
            try:
                if await locator.is_visible(timeout=1500):
                    input_type = (await locator.get_attribute("type") or "").lower()
                    if input_type == "password":
                        raise PermissionError("Safety block: Refusing to type into a password field.")
                    await locator.fill(value, timeout=5000)
                    if submit:
                        await locator.press("Enter")
                    return {"filled": clean, "submit": submit, "message": f'Filled "{clean}"'}
            except PermissionError:
                raise
            except Exception:
                continue

        raise LookupError(f'Could not find input matching "{clean}".')

    async def scroll(self, direction: str = "down", amount: int = 600, tab_index: int | None = None) -> Dict[str, Any]:
        page = await self._get_active_page(tab_index)
        d = direction.lower()
        amt = max(50, min(5000, int(amount)))
        if d == "top":
            await page.evaluate("window.scrollTo({ top: 0, behavior: 'smooth' })")
        elif d == "bottom":
            await page.evaluate("window.scrollTo({ top: document.body.scrollHeight, behavior: 'smooth' })")
        elif d == "up":
            await page.evaluate(f"window.scrollBy({{ top: -{amt}, behavior: 'smooth' }})")
        else:
            await page.evaluate(f"window.scrollBy({{ top: {amt}, behavior: 'smooth' }})")
        return {"direction": d, "amount": amt, "message": f"Scrolled page {d}"}

    # Authorized Social Media & WhatsApp Helpers (never bypasses login/OTP/CAPTCHA)
    async def youtube_search(self, query: str) -> Dict[str, Any]:
        url = f"https://www.youtube.com/results?search_query={quote_plus(query.strip())}"
        res = await self.open_url(url, new_tab=True)
        page = await self._get_active_page()
        await page.wait_for_timeout(1200)
        videos = await page.evaluate(
            """() => Array.from(document.querySelectorAll('a#video-title')).slice(0, 10).map(a => ({
                title: (a.textContent || '').trim(),
                href: a.href
            })).filter(v => v.title && v.href)"""
        )
        return {
            "query": query,
            "url": res["url"],
            "videos": videos,
            "tabs": res["tabs"],
            "message": f'Searched YouTube for "{query}" ({len(videos)} videos)',
        }

    async def facebook_action(self, action: str, query: str = "") -> Dict[str, Any]:
        act = (action or "open").lower()
        if act == "search" and query.strip():
            url = f"https://www.facebook.com/search/top?q={quote_plus(query.strip())}"
            res = await self.open_url(url, new_tab=True)
        else:
            res = await self.open_url("https://www.facebook.com/", new_tab=True)

        page = await self._get_active_page()
        await page.wait_for_timeout(1400)
        logged_out = await page.locator('input[name="email"], input[name="pass"]').count() > 0
        if logged_out:
            return {
                "url": page.url,
                "loginRequired": True,
                "tabs": res["tabs"],
                "message": "Facebook requires manual login first. Please sign in to your account and ask Fiha again.",
            }
        content = await self.read_page()
        return {
            "url": page.url,
            "loginRequired": False,
            "content": content["content"][:6000],
            "tabs": res["tabs"],
            "message": f'Opened Facebook ({act})',
        }

    async def whatsapp_action(
        self,
        action: str = "open",
        contact: str = "",
        message_text: str = "",
        send: bool = False,
    ) -> Dict[str, Any]:
        act = (action or "open").lower()
        ctx = await self._ensure_context()
        # Reuse already-open WhatsApp Web tab if present
        page = next((p for p in ctx.pages if not p.is_closed() and "web.whatsapp.com" in (p.url or "")), None)
        if page is None:
            page = await ctx.new_page()
            await page.goto("https://web.whatsapp.com/", wait_until="domcontentloaded", timeout=30000)
        await page.bring_to_front()
        await page.wait_for_timeout(1500)

        qr_visible = await page.locator('canvas[aria-label*="Scan"], div[data-ref]').count() > 0
        if qr_visible:
            return {
                "url": page.url,
                "loginRequired": True,
                "message": "WhatsApp Web needs you to scan the QR code manually first. Once logged in, Fiha can help.",
            }

        if contact.strip():
            search_box = page.locator('div[contenteditable="true"][data-tab="3"]').first
            if await search_box.is_visible(timeout=4000):
                await search_box.click()
                await search_box.fill(contact.strip())
                await page.wait_for_timeout(900)
                first_chat = page.locator('div[role="listitem"]').first
                if await first_chat.is_visible(timeout=3000):
                    await first_chat.click()
                    await page.wait_for_timeout(600)

        if act == "read":
            msgs = await page.evaluate(
                """() => Array.from(document.querySelectorAll('div.message-in, div.message-out'))
                  .slice(-15).map(el => (el.innerText || '').trim()).filter(Boolean)"""
            )
            return {
                "contact": contact,
                "messages": msgs,
                "message": f"Read {len(msgs)} recent WhatsApp message(s)",
            }

        if act in ("draft", "send") and message_text.strip():
            composer = page.locator('footer div[contenteditable="true"]').first
            if await composer.is_visible(timeout=4000):
                await composer.click()
                await composer.fill(message_text.strip())
                if send:
                    await composer.press("Enter")
                    return {
                        "contact": contact,
                        "sent": True,
                        "message": f'Sent WhatsApp message to "{contact or "active chat"}"',
                    }
                return {
                    "contact": contact,
                    "sent": False,
                    "drafted": True,
                    "message": f'Prepared WhatsApp draft for "{contact or "active chat"}" (not sent yet)',
                }

        return {"url": page.url, "loginRequired": False, "message": "Opened WhatsApp Web"}

    async def close(self) -> None:
        try:
            if self._context and self.active_mode == "persistent_profile":
                await self._context.close()
            if self._pw:
                await self._pw.stop()
        except Exception:
            pass
        self._context = None
        self._browser = None
        self._pw = None
        self.active_mode = "disconnected"
