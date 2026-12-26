#!/usr/bin/env python3
"""Saves the exports of the userscript in one folder and tells it what is there.

A browser script cannot write outside the download folder, so it sends its files
here. The folder is the only record: the index is read from the archives in it,
and `.index.json` is a cache of that. Files added or deleted by hand count too.

Listens on 127.0.0.1 only. Needs Python 3.9 or later and nothing else.
"""
import argparse
import hashlib
import json
import os
import secrets
import sys
import threading
import zipfile
from datetime import datetime
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

# 10 - Constants
VERSION = "1.0.0"
PORT = 47615
FOLDER = "~/.chatgpt-export-ab"
PREVIOUS = "previous"
CACHE = ".index.json"
CACHE_VERSION = 1
MAX_BODY = 4 * 1024**3
MAX_MANIFEST = 256 * 1024**2
CONVERSATION_SCHEMA = "chatgpt-exporter-local/conversation"
BULK_SCHEMA = "chatgpt-exporter-local/bulk"


class Refused(Exception):
    """A request that is answered with an error"""

    def __init__(self, status, message):
        super().__init__(message)
        self.status = status


# 20 - Read an archive
def to_ms(time):
    """Unix ms from the ISO text or Unix seconds that ChatGPT uses, 0 if there is none"""
    if isinstance(time, bool) or time is None:
        return 0
    if isinstance(time, (int, float)):
        return int(time * 1000)
    try:
        return int(datetime.fromisoformat(str(time).replace("Z", "+00:00")).timestamp() * 1000)
    except ValueError:
        return 0


def entries_of_info(info):
    """What a manifest or `_archive` object says is in the file"""
    if not isinstance(info, dict):
        return []
    exported = to_ms(info.get("exported_at"))
    if info.get("schema") == CONVERSATION_SCHEMA:
        conversation = info.get("conversation") or {}
        listed = info.get("list_entry") or {}
        # The list and the conversation can disagree on the last change. The later one counts.
        updated = max(to_ms(conversation.get("updated_at")), to_ms(listed.get("update_time")))
        found = [(conversation.get("id"), updated, info.get("status"))]
    elif info.get("schema") == BULK_SCHEMA:
        found = [(c.get("id"), to_ms(c.get("updated_at")), c.get("status")) for c in info.get("conversations") or []]
    else:
        return []
    return [
        {"id": id_, "updated": updated, "status": status, "exported": exported}
        for id_, updated, status in found
        if isinstance(id_, str) and id_ and isinstance(status, str)
    ]


def read_entries(path):
    """The conversations in a file, or none if it is not one of our JSON archives"""
    try:
        if path.suffix == ".zip":
            with zipfile.ZipFile(path) as archive:
                if archive.getinfo("manifest.json").file_size > MAX_MANIFEST:
                    return []
                return entries_of_info(json.loads(archive.read("manifest.json")))
        if path.suffix == ".json":
            data = json.loads(path.read_bytes())
            return entries_of_info(data.get("_archive")) if isinstance(data, dict) else []
    except (OSError, ValueError, KeyError, AttributeError, TypeError, zipfile.BadZipFile, RuntimeError):
        pass
    return []


def rank(entry):
    """The best copy of a chat: the latest content, then a complete one, then the latest export"""
    return entry["updated"], entry["status"] != "partial", entry["exported"]


# 30 - The folder
def check_name(name):
    if (
        not name
        or name.startswith(".")
        or "/" in name
        or "\\" in name
        or any(ord(c) < 32 or ord(c) == 127 for c in name)
        or len(name.encode("utf-8", "surrogatepass")) > 255
    ):
        raise Refused(400, "The file name is not allowed.")


def numbered(folder, name):
    """`name`, or `name-2` and so on until it is free"""
    stem, dot, extension = name.rpartition(".")
    if not dot:
        stem, extension = name, ""
    count = 1
    while True:
        candidate = name if count == 1 else f"{stem}-{count}{dot}{extension}"
        if not os.path.lexists(folder / candidate):
            return candidate
        count += 1


def hash_file(path):
    digest = hashlib.sha256()
    with open(path, "rb") as file:
        while chunk := file.read(1024 * 1024):
            digest.update(chunk)
    return digest.hexdigest()


class Store:
    def __init__(self, folder):
        self.folder = Path(folder).expanduser().absolute()
        self.folder.mkdir(mode=0o700, parents=True, exist_ok=True)
        self.lock = threading.RLock()
        self.files = self._load_cache()
        for leftover in self.folder.glob(".upload-*"):
            leftover.unlink(missing_ok=True)

    def label(self):
        home = str(Path.home())
        text = str(self.folder)
        return "~" + text[len(home):] if text.startswith(home + os.sep) else text

    def _load_cache(self):
        try:
            data = json.loads((self.folder / CACHE).read_text("utf-8"))
            files = data["files"] if data["version"] == CACHE_VERSION else {}
            return {name: file for name, file in files.items() if file.keys() == {"size", "mtime", "entries"}}
        except (OSError, ValueError, KeyError, TypeError, AttributeError):
            return {}

    def _save_cache(self):
        temporary = self.folder / (CACHE + ".new")
        temporary.write_text(json.dumps({"version": CACHE_VERSION, "files": self.files}), "utf-8")
        os.replace(temporary, self.folder / CACHE)

    def scan(self):
        """Brings the cache in line with the folder. Reads only files that are new or changed."""
        with self.lock:
            files = {}
            for item in os.scandir(self.folder):
                if item.name.startswith(".") or not item.is_file(follow_symlinks=False):
                    continue
                stat = item.stat(follow_symlinks=False)
                known = self.files.get(item.name)
                if known and known["size"] == stat.st_size and known["mtime"] == stat.st_mtime_ns:
                    files[item.name] = known
                else:
                    files[item.name] = {
                        "size": stat.st_size,
                        "mtime": stat.st_mtime_ns,
                        "entries": read_entries(Path(item.path)),
                    }
            if files != self.files:
                self.files = files
                try:
                    self._save_cache()
                except OSError as error:
                    # Only a cache, the next start reads the files again
                    print(f"could not write {CACHE}: {error}", file=sys.stderr)

    def index(self):
        with self.lock:
            self.scan()
            best = {}
            for name, file in self.files.items():
                for entry in file["entries"]:
                    current = best.get(entry["id"])
                    if current is None or rank(entry) > rank(current):
                        best[entry["id"]] = {**entry, "file": name}
            return best

    def add(self, name, temporary, digest):
        """Moves a finished upload into place. Never replaces a file."""
        with self.lock:
            target = self.folder / name
            if target.is_file() and not target.is_symlink() and hash_file(target) == digest:
                os.unlink(temporary)
            else:
                name = numbered(self.folder, name)
                os.link(temporary, self.folder / name)
                os.unlink(temporary)
                sync_folder(self.folder)
            self.scan()
            self._retire(name)
            return name

    def _retire(self, added):
        """Leaves the best copy of a chat in the folder and moves the others to `previous`"""
        entries = self.files[added]["entries"]
        if len(entries) != 1:
            return
        id_ = entries[0]["id"]
        # A bulk ZIP holds other chats as well and stays where it is
        copies = [
            (rank(file["entries"][0]), name == added, name)
            for name, file in self.files.items()
            if len(file["entries"]) == 1 and file["entries"][0]["id"] == id_
        ]
        old = sorted(copies)[:-1]
        if not old:
            return
        previous = self.folder / PREVIOUS
        previous.mkdir(mode=0o700, exist_ok=True)
        for _, _, name in old:
            os.rename(self.folder / name, previous / numbered(previous, name))
        self.scan()


def sync_folder(folder):
    descriptor = os.open(folder, os.O_RDONLY)
    try:
        os.fsync(descriptor)
    finally:
        os.close(descriptor)


# 40 - HTTP
class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    server_version = "chatgpt-export-helper"
    sys_version = ""
    timeout = 120

    def do_GET(self):
        self.answer({"/v1/status": self.get_status, "/v1/index": self.get_index})

    def do_POST(self):
        self.answer({"/v1/files": self.post_file})

    def do_OPTIONS(self):
        # A web page has to ask first before it may send our header. It never may.
        self.answer({})

    def answer(self, routes):
        # The body may be unread when a request is refused
        self.close_connection = True
        try:
            self.check_caller()
            url = urlsplit(self.path)
            if url.path not in routes:
                raise Refused(404, "Not found.")
            status, body = 200, routes[url.path](parse_qs(url.query))
        except Refused as error:
            status, body = error.status, {"error": str(error)}
        except OSError as error:
            print(f"{self.command} failed: {error.strerror}", file=sys.stderr)
            status, body = 507, {"error": f"The file could not be written: {error.strerror}"}
        data = json.dumps(body).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("Connection", "close")
        self.end_headers()
        self.wfile.write(data)

    def check_caller(self):
        """Keeps web pages out.

        A page can send requests to 127.0.0.1, but not with this header, and a
        page that points its own host name here still sends that name as Host.
        """
        if self.headers.get("Host") != f"127.0.0.1:{self.server.server_port}":
            raise Refused(403, "Wrong host.")
        if self.headers.get("X-ChatGPT-Export") != "1":
            raise Refused(403, "Not allowed.")

    def get_status(self, _query):
        return {"version": VERSION, "folder": self.server.store.label()}

    def get_index(self, _query):
        # File names have chat titles in them and stay here
        index = {
            id_: {key: entry[key] for key in ("updated", "status", "exported")}
            for id_, entry in self.server.store.index().items()
        }
        return {"version": VERSION, "folder": self.server.store.label(), "conversations": index}

    def post_file(self, query):
        store = self.server.store
        name = query.get("name", [""])[0]
        check_name(name)
        expected = (self.headers.get("X-Content-SHA256") or "").lower()
        try:
            length = int(self.headers.get("Content-Length") or "")
        except ValueError:
            raise Refused(411, "The length is missing.") from None
        if not 0 < length <= MAX_BODY:
            raise Refused(413, "The file is empty or too large.")

        temporary = store.folder / f".upload-{secrets.token_hex(8)}"
        try:
            digest = hashlib.sha256()
            with open(os.open(temporary, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), "wb") as file:
                while length > 0:
                    chunk = self.rfile.read(min(length, 1024 * 1024))
                    if not chunk:
                        raise Refused(400, "The file did not arrive completely.")
                    digest.update(chunk)
                    file.write(chunk)
                    length -= len(chunk)
                file.flush()
                os.fsync(file.fileno())
            if digest.hexdigest() != expected:
                raise Refused(400, "The file was damaged on the way.")
            saved = store.add(name, temporary, expected)
        finally:
            temporary.unlink(missing_ok=True)
        return {"folder": store.label(), "file": saved}

    def log_message(self, *_args):
        """File names have chat titles in them, so requests are not logged"""


class Server(ThreadingHTTPServer):
    daemon_threads = True

    def __init__(self, store, port=PORT):
        self.store = store
        super().__init__(("127.0.0.1", port), Handler)


# 50 - Start
def main():
    parser = argparse.ArgumentParser(description="Saves ChatGPT exports in one folder.")
    parser.add_argument("--folder", default=FOLDER)
    parser.add_argument("--port", type=int, default=PORT)
    options = parser.parse_args()
    os.umask(0o077)
    store = Store(options.folder)
    server = Server(store, options.port)
    print(f"saving to {store.label()}, port {server.server_port}", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
