# Fiha — Local Windows Desktop Agent

No Chrome Extension is required. This lightweight Python 3.12+ Windows runtime gives Fiha secure, authorized access to your local apps, folders, documents, screen, keyboard/mouse, and Chrome browser via Playwright.

## Quick 2-Step Setup (Windows 10 / 11)

1. Unzip `fiha-desktop-agent.zip` anywhere on your computer (e.g., `Desktop\fiha-desktop-agent`).
2. Double-click **`installer\start_fiha_agent.bat`**.
   - First launch automatically sets up an isolated Python `.venv` and installs dependencies.
   - Once started, Fiha Web App detects `127.0.0.1:8765` and connects automatically — green **Connected** status appears immediately!

## Controlling Your Existing Logged-In Chrome Session (No Extension)

- **Recommended (CDP Existing Session Mode):** Close Chrome, then double-click **`installer\Launch_Chrome_For_Fiha.bat`**. This opens your real Google Chrome with a localhost-only DevTools port (`127.0.0.1:9222`), so Fiha can automate your real logged-in Facebook, YouTube, Gmail, and WhatsApp Web tabs without any Chrome Extension.
- **Automatic Fallback (Persistent Fiha Profile):** If port `9222` is not active, Fiha opens a dedicated persistent Chrome profile at `%LOCALAPPDATA%\Fiha\chrome-profile` (never overwrites your default Chrome profile). Sign in once and your sessions remain saved.

## Security Controls Built-In

- Binds strictly to `127.0.0.1` (localhost only — never exposed to the network).
- Authenticated with your auto-paired Fiha token in `desktop-agent\agent-config.json`.
- Blocks `cmd`, `powershell`, `regedit`, `diskpart`, and arbitrary shell execution.
- Confines file operations to your authorized folders (`Desktop`, `Downloads`, `Documents`, `Pictures`, `Videos`, `Music`).
- Supports instant **Emergency STOP** from the Fiha top bar or `Ctrl+C` in the terminal.

## Packaging as a Windows `.exe`

Run **`installer\build_windows.bat`** to compile `dist\FihaDesktopAgent.exe` with PyInstaller.
