"""
Fiha Local Desktop Agent — Authorized Windows File & Folder Manager.
Strictly enforces PermissionManager directory confinement on every operation.
"""

from __future__ import annotations

import mimetypes
import os
import shutil
import subprocess
import sys
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List

from permissions import PermissionManager

try:
    from pypdf import PdfReader
except ImportError:
    PdfReader = None  # type: ignore

try:
    import docx  # type: ignore
except ImportError:
    docx = None  # type: ignore

try:
    from send2trash import send2trash
except ImportError:
    send2trash = None  # type: ignore


def _entry_meta(p: Path) -> Dict[str, Any]:
    stat = p.stat()
    mime, _ = mimetypes.guess_type(str(p))
    return {
        "name": p.name,
        "path": str(p),
        "isDirectory": p.is_dir(),
        "extension": p.suffix.lower() if p.is_file() else "",
        "mimeType": mime or ("inode/directory" if p.is_dir() else "application/octet-stream"),
        "sizeBytes": stat.st_size if p.is_file() else 0,
        "modifiedAt": datetime.fromtimestamp(stat.st_mtime, tz=timezone.utc).isoformat(),
    }


class FileManager:
    def __init__(self, permissions: PermissionManager) -> None:
        self.permissions = permissions

    def open_folder(self, raw_path: str) -> Dict[str, Any]:
        target = self.permissions.resolve_authorized_path(raw_path, must_exist=True)
        if not target.is_dir():
            target = target.parent
        if sys.platform == "win32":
            os.startfile(str(target))  # type: ignore[attr-defined]
        else:
            subprocess.Popen(["xdg-open", str(target)], shell=False)
        return {"path": str(target), "message": f'Opened folder "{target}"'}

    def open_file(self, raw_path: str) -> Dict[str, Any]:
        target = self.permissions.resolve_authorized_path(raw_path, must_exist=True)
        if sys.platform == "win32":
            os.startfile(str(target))  # type: ignore[attr-defined]
        else:
            subprocess.Popen(["xdg-open", str(target)], shell=False)
        return {"path": str(target), "name": target.name, "message": f'Opened "{target.name}"'}

    def list_directory(self, raw_path: str, limit: int = 80) -> Dict[str, Any]:
        target = self.permissions.resolve_authorized_path(raw_path, must_exist=True)
        if not target.is_dir():
            raise NotADirectoryError(f'"{target}" is not a directory.')
        items: List[Dict[str, Any]] = []
        for entry in sorted(target.iterdir(), key=lambda x: (not x.is_dir(), x.name.lower())):
            try:
                items.append(_entry_meta(entry))
            except OSError:
                continue
            if len(items) >= limit:
                break
        return {
            "path": str(target),
            "count": len(items),
            "items": items,
            "message": f'Listed {len(items)} item(s) in "{target.name or target}"',
        }

    def find_files(
        self,
        query: str = "",
        extension: str = "",
        root: str = "",
        max_results: int = 40,
    ) -> Dict[str, Any]:
        self.permissions.check_not_stopped()
        roots: List[Path]
        if root.strip():
            roots = [self.permissions.resolve_authorized_path(root, must_exist=True)]
        else:
            roots = [Path(d) for d in self.permissions.allowed_directories if Path(d).exists()]

        needle = query.strip().lower()
        ext = extension.strip().lower()
        if ext and not ext.startswith("."):
            ext = f".{ext}"

        matches: List[Dict[str, Any]] = []
        for base in roots:
            for dirpath, _dirnames, filenames in os.walk(base):
                self.permissions.check_not_stopped()
                for fname in filenames:
                    lower_name = fname.lower()
                    if ext and not lower_name.endswith(ext):
                        continue
                    if needle and needle not in lower_name:
                        continue
                    full = Path(dirpath) / fname
                    try:
                        self.permissions.resolve_authorized_path(str(full), must_exist=True)
                        matches.append(_entry_meta(full))
                    except Exception:
                        continue
                    if len(matches) >= max_results:
                        break
                if len(matches) >= max_results:
                    break
            if len(matches) >= max_results:
                break

        return {
            "query": query,
            "extension": ext,
            "count": len(matches),
            "files": matches,
            "message": f"Found {len(matches)} matching file(s)",
        }

    def read_document(self, raw_path: str, max_chars: int = 12000) -> Dict[str, Any]:
        target = self.permissions.resolve_authorized_path(raw_path, must_exist=True)
        if not target.is_file():
            raise IsADirectoryError(f'"{target}" is a folder, not a file.')

        ext = target.suffix.lower()
        text = ""
        if ext == ".pdf":
            if PdfReader is None:
                raise RuntimeError("pypdf is required to read PDF files. Run pip install pypdf.")
            reader = PdfReader(str(target))
            pages = []
            for idx, page in enumerate(reader.pages[:30]):
                pages.append(f"--- Page {idx + 1} ---\n{(page.extract_text() or '').strip()}")
            text = "\n\n".join(pages)
        elif ext == ".docx":
            if docx is None:
                raise RuntimeError("python-docx is required to read Word .docx files.")
            doc = docx.Document(str(target))
            text = "\n".join(p.text for p in doc.paragraphs if p.text.strip())
        elif ext in {".txt", ".md", ".csv", ".json", ".log", ".py", ".js", ".ts", ".html", ".css", ".xml", ".yaml", ".yml"}:
            text = target.read_text(encoding="utf-8", errors="replace")
        else:
            raise ValueError(f'Unsupported document type "{ext}". Supported: PDF, DOCX, TXT, MD, CSV, JSON, code files.')

        clipped = text.strip()[:max_chars]
        return {
            "path": str(target),
            "name": target.name,
            "extension": ext,
            "content": clipped,
            "truncated": len(text) > max_chars,
            "message": f'Read content from "{target.name}" ({len(clipped)} chars)',
        }

    def create_folder(self, raw_path: str) -> Dict[str, Any]:
        target = self.permissions.resolve_authorized_path(raw_path, must_exist=False)
        target.mkdir(parents=True, exist_ok=True)
        return {"path": str(target), "message": f'Created folder "{target}"'}

    def rename_file(self, raw_path: str, new_name: str) -> Dict[str, Any]:
        source = self.permissions.resolve_authorized_path(raw_path, must_exist=True)
        clean_name = Path(new_name.strip()).name
        if not clean_name or clean_name in {".", ".."}:
            raise ValueError("Invalid new filename.")
        dest = self.permissions.resolve_authorized_path(str(source.parent / clean_name), must_exist=False)
        if dest.exists():
            raise FileExistsError(f'A file or folder named "{clean_name}" already exists.')
        source.rename(dest)
        return {"oldPath": str(source), "newPath": str(dest), "message": f'Renamed "{source.name}" to "{dest.name}"'}

    def copy_file(self, src_path: str, dst_path: str) -> Dict[str, Any]:
        source = self.permissions.resolve_authorized_path(src_path, must_exist=True)
        dest = self.permissions.resolve_authorized_path(dst_path, must_exist=False)
        if dest.is_dir():
            dest = self.permissions.resolve_authorized_path(str(dest / source.name), must_exist=False)
        if source.is_dir():
            shutil.copytree(source, dest, dirs_exist_ok=True)
        else:
            dest.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(source, dest)
        return {"source": str(source), "destination": str(dest), "message": f'Copied "{source.name}" to "{dest}"'}

    def move_file(self, src_path: str, dst_path: str) -> Dict[str, Any]:
        source = self.permissions.resolve_authorized_path(src_path, must_exist=True)
        dest = self.permissions.resolve_authorized_path(dst_path, must_exist=False)
        if dest.is_dir():
            dest = self.permissions.resolve_authorized_path(str(dest / source.name), must_exist=False)
        dest.parent.mkdir(parents=True, exist_ok=True)
        shutil.move(str(source), str(dest))
        return {"source": str(source), "destination": str(dest), "message": f'Moved "{source.name}" to "{dest}"'}

    def delete_file(self, raw_path: str) -> Dict[str, Any]:
        target = self.permissions.resolve_authorized_path(raw_path, must_exist=True)
        if send2trash is not None:
            send2trash(str(target))
            return {"path": str(target), "recycled": True, "message": f'Moved "{target.name}" to Recycle Bin'}
        if target.is_dir():
            shutil.rmtree(target)
        else:
            target.unlink()
        return {"path": str(target), "recycled": False, "message": f'Deleted "{target.name}"'}
