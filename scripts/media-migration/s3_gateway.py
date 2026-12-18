"""Phase-specific HTTP relay for the isolated S3 lab only."""
import json
import sys
from http.client import HTTPConnection
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from threading import Lock, Thread
from urllib.parse import urlsplit

PHASE = sys.argv[1]
LOCK = Lock()
seen = set()


class Gateway(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, *args):
        pass

    def forward(self):
        store = self.server.store
        path = urlsplit(self.path)
        if PHASE == "resume" and self.command == "GET" and path.path == "/characters/outage-probe":
            print(json.dumps({"injected": "persistent_outage"}))
            self.send_error(503)
            return
        if self.command == "PUT":
            allowed = (PHASE == "seed" and (store == "source" or path.path.count("/") == 1)
                       or PHASE == "copy" and store == "target" and self.headers.get("If-None-Match") == "*")
            if not allowed or path.query:
                self.send_error(403)
                return
        fault = None
        if PHASE == "copy":
            # Exact keys avoid depending on thread scheduling or page order.
            with LOCK:
                for method, side, suffix, kind in (
                    ("GET", "source", "/00010.bin", "truncated_download"),
                    ("GET", "source", "/00011.bin", "busy"),
                    ("PUT", "target", "/00012.bin", "interrupted_upload"),
                    ("PUT", "target", "/00013.bin", "lost_ack"),
                ):
                    if (self.command, store) == (method, side) and path.path.endswith(suffix) and kind not in seen:
                        seen.add(kind)
                        fault = kind
                        print(json.dumps({"injected": kind, "key": path.path}))
        length = int(self.headers.get("Content-Length", "0"))
        if fault == "interrupted_upload":
            self.rfile.read(length // 2)
            self.close_connection = True
            return
        if fault == "busy":
            self.send_error(503)
            return
        if not hasattr(self, "upstream"):
            self.upstream = HTTPConnection(store, 9000, timeout=20)
        try:
            body = self.rfile.read(length) if length else None
            headers = {k: v for k, v in self.headers.items() if k.lower() not in ("connection", "expect")}
            self.upstream.request(self.command, self.path, body, headers)
            response = self.upstream.getresponse()
            data = response.read()
            if fault == "lost_ack" and 200 <= response.status < 300:
                print(json.dumps({"committed_before_disconnect": path.path, "status": response.status}))
                self.close_connection = True
                return
            self.send_response_only(response.status)
            for k, v in response.getheaders():
                if k.lower() not in ("connection", "transfer-encoding", "content-length"):
                    self.send_header(k, v)
            size = response.getheader("Content-Length", "0") if self.command == "HEAD" else str(len(data))
            self.send_header("Content-Length", size)
            self.end_headers()
            if fault == "truncated_download":
                self.wfile.write(data[:len(data)//2])
                self.close_connection = True
            else:
                self.wfile.write(data)
        except OSError:
            self.close_connection = True

    do_GET = do_HEAD = do_PUT = forward

    def finish(self):
        if hasattr(self, "upstream"):
            self.upstream.close()
        super().finish()


for port, store in [(9001, "source"), (9002, "target")]:
    server = ThreadingHTTPServer(("0.0.0.0", port), Gateway)
    server.store = store
    if store == "source":
        Thread(target=server.serve_forever, daemon=True).start()
    else:
        server.serve_forever()
