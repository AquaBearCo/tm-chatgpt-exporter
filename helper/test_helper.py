"""python3 -m unittest helper/test_helper.py"""
import hashlib
import http.client
import io
import json
import os
import sys
import tempfile
import threading
import unittest
import zipfile
from pathlib import Path
from urllib.parse import quote

sys.path.insert(0, str(Path(__file__).parent))
import chatgpt_export_helper as helper

HEADERS = {"X-ChatGPT-Export": "1"}


def info(id_="chat-1", updated="2026-01-01T00:00:00.000Z", exported="2026-02-01T00:00:00.000Z", status="complete", listed=None):
    return {
        "schema": helper.CONVERSATION_SCHEMA,
        "exported_at": exported,
        "status": status,
        "conversation": {"id": id_, "updated_at": updated},
        "list_entry": {"update_time": listed} if listed else None,
    }


def as_json(archive):
    return json.dumps({"title": "Neutral", "mapping": {}, "_archive": archive}).encode()


def as_zip(manifest):
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w") as file:
        file.writestr("manifest.json", json.dumps(manifest))
        file.writestr("conversation.json", "{}")
    return buffer.getvalue()


class HelperTest(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporary.cleanup)
        self.folder = Path(self.temporary.name) / "exports"
        self.start()

    def start(self):
        self.server = helper.Server(helper.Store(self.folder), 0)
        threading.Thread(target=self.server.serve_forever, args=(0.02,), daemon=True).start()
        self.addCleanup(self.stop, self.server)

    @staticmethod
    def stop(server):
        server.shutdown()
        server.server_close()

    def request(self, method, path, body=None, headers=None):
        connection = http.client.HTTPConnection("127.0.0.1", self.server.server_port, timeout=10)
        try:
            connection.request(method, path, body, HEADERS if headers is None else headers)
            response = connection.getresponse()
            return response.status, json.loads(response.read()), response.headers
        finally:
            connection.close()

    def save(self, name, body, **headers):
        all_headers = {**HEADERS, "X-Content-SHA256": hashlib.sha256(body).hexdigest(), **headers}
        status, answer, _ = self.request("POST", f"/v1/files?name={quote(name)}", body, all_headers)
        return status, answer

    def index(self):
        return self.request("GET", "/v1/index")[1]["conversations"]

    def file_of(self, id_):
        return self.server.store.index()[id_]["file"]

    def names(self, folder=""):
        return sorted(p.name for p in (self.folder / folder).iterdir() if p.is_file() and not p.name.startswith("."))

    def test_saves_the_exact_bytes_and_knows_the_chat(self):
        body = as_zip(info(updated="2026-01-01T00:00:01.500Z"))
        self.assertEqual(self.save("A \u00e9\u6f22 & b.zip", body), (200, {"folder": self.server.store.label(), "file": "A \u00e9\u6f22 & b.zip"}))
        self.assertEqual((self.folder / "A \u00e9\u6f22 & b.zip").read_bytes(), body)
        self.assertEqual(self.index(), {"chat-1": {"updated": 1767225601500, "status": "complete", "exported": 1769904000000}})
        self.assertEqual(os.stat(self.folder / "A \u00e9\u6f22 & b.zip").st_mode & 0o077, 0)
        self.assertEqual(os.stat(self.folder).st_mode & 0o077, 0)

    def test_the_later_of_both_change_times_counts(self):
        self.save("a.json", as_json(info(listed="2026-01-05T00:00:00Z")))
        self.assertEqual(self.index()["chat-1"]["updated"], helper.to_ms("2026-01-05T00:00:00Z"))
        self.assertEqual(helper.to_ms(1767225600.25), 1767225600250)

    def test_a_new_version_moves_the_old_one_aside(self):
        self.save("old.json", as_json(info()))
        self.save("other.json", as_json(info("chat-2")))
        self.save("new.zip", as_zip(info(updated="2026-01-02T00:00:00Z", exported="2026-02-02T00:00:00Z")))
        self.assertEqual(self.names(), ["new.zip", "other.json"])
        self.assertEqual(self.names("previous"), ["old.json"])
        self.assertEqual(self.file_of("chat-1"), "new.zip")

    def test_a_worse_copy_does_not_take_over(self):
        self.save("good.json", as_json(info()))
        self.save("partial.json", as_json(info(status="partial", exported="2026-03-01T00:00:00Z")))
        self.assertEqual(self.names(), ["good.json"])
        self.assertEqual(self.names("previous"), ["partial.json"])
        self.assertEqual(self.index()["chat-1"]["status"], "complete")

    def test_never_replaces_a_file(self):
        self.save("a.md", b"one")
        self.assertEqual(self.save("a.md", b"two")[1]["file"], "a-2.md")
        self.assertEqual(self.save("a.md", b"one")[1]["file"], "a.md")
        self.assertEqual(self.names(), ["a-2.md", "a.md"])
        self.assertEqual((self.folder / "a.md").read_bytes(), b"one")

    def test_follows_what_happens_in_the_folder(self):
        self.save("a.json", as_json(info()))
        (self.folder / "a.json").unlink()
        self.assertEqual(self.index(), {})
        (self.folder / "copied.json").write_bytes(as_json(info("chat-3")))
        (self.folder / "bulk.zip").write_bytes(as_zip({
            "schema": helper.BULK_SCHEMA,
            "exported_at": "2026-02-01T00:00:00Z",
            "conversations": [{"id": "b1", "updated_at": "2026-01-01T00:00:00Z", "status": "complete"}, {"id": "b2", "updated_at": None, "status": "partial"}],
        }))
        self.assertEqual(sorted(self.index()), ["b1", "b2", "chat-3"])
        self.save("newer.json", as_json(info("b1", updated="2026-01-09T00:00:00Z")))
        self.assertIn("bulk.zip", self.names())
        self.assertEqual(self.file_of("b1"), "newer.json")

    def test_starts_again_with_and_without_its_cache(self):
        self.save("a.json", as_json(info()))
        before = self.index()
        (self.folder / ".upload-dead").write_bytes(b"half")
        self.start()
        self.assertEqual(self.index(), before)
        self.assertFalse((self.folder / ".upload-dead").exists())
        for text in ("{", "[]", '{"version": 0}', '{"version": 1, "files": {"a.json": 1}}'):
            (self.folder / ".index.json").write_text(text)
            self.start()
            self.assertEqual(self.index(), before)

    def test_other_and_damaged_files_are_no_chats(self):
        for name, data in {"x.zip": b"PK", "x.json": b"{", "list.json": b"[1]", "y.json": b'{"_archive": 1}', "n.md": b"text",
                           "z.json": b'{"_archive": {"schema": "chatgpt-exporter-local/conversation", "conversation": {"id": 5}}}'}.items():
            self.folder.joinpath(name).write_bytes(data)
        self.assertEqual(self.index(), {})

    def test_refuses_damaged_and_short_uploads(self):
        status, answer = self.save("a.json", b"data", **{"X-Content-SHA256": "0" * 64})
        self.assertEqual((status, answer["error"]), (400, "The file was damaged on the way."))
        self.assertEqual(self.save("a.json", b"")[0], 413)
        self.assertEqual(list(self.folder.glob("*a.json*")) + list(self.folder.glob(".upload-*")), [])

    def test_refuses_names_that_leave_the_folder(self):
        for name in ("", ".", "..", ".hidden", "../a", "a/b", "/etc/x", "a\\b", "a\nb", "a\0b", "\u00e9" * 128):
            self.assertEqual(self.save(name, b"data")[0], 400, repr(name))
        self.assertEqual([p.name for p in self.folder.parent.iterdir()], ["exports"])

    def test_keeps_web_pages_out(self):
        for headers in ({}, {"Origin": "https://example.com"}, {**HEADERS, "Host": "example.com"}, {**HEADERS, "Host": f"localhost:{self.server.server_port}"}):
            self.assertEqual(self.request("GET", "/v1/index", headers=headers)[0], 403, headers)
        status, _, answered = self.request("OPTIONS", "/v1/files", headers={"Origin": "https://example.com", "Access-Control-Request-Headers": "x-chatgpt-export"})
        self.assertEqual(status, 403)
        self.assertFalse([name for name in answered if name.lower().startswith("access-control")])
        self.assertEqual(self.server.server_address[0], "127.0.0.1")

    def test_many_at_once(self):
        threads = [threading.Thread(target=self.save, args=(f"{n}.json", as_json(info(f"c{n}")))) for n in range(20)]
        for thread in threads:
            thread.start()
        for thread in threads:
            thread.join()
        self.assertEqual(len(self.index()), 20)


if __name__ == "__main__":
    unittest.main()
