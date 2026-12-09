#!/usr/bin/env python3
"""Локальный сервер сайта: http://127.0.0.1:8010 (как GitHub Pages: неизвестный адрес → 404.html).

    python3 tools/serve.py [--port 8010] [--no-open]
"""
import argparse
import http.server
import pathlib
import webbrowser

ROOT = pathlib.Path(__file__).resolve().parent.parent


class Handler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *a, **kw):
        super().__init__(*a, directory=str(ROOT), **kw)

    def send_error(self, code, message=None, explain=None):
        if code == 404 and (ROOT / "404.html").exists():
            body = (ROOT / "404.html").read_bytes()
            self.send_response(404)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        super().send_error(code, message, explain)


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--port", type=int, default=8010)
    ap.add_argument("--no-open", action="store_true", help="не открывать браузер")
    a = ap.parse_args()
    url = f"http://127.0.0.1:{a.port}/"
    print(f"Сайт: {url}  (Ctrl+C — остановить)")
    if not a.no_open:
        webbrowser.open(url)
    http.server.ThreadingHTTPServer(("127.0.0.1", a.port), Handler).serve_forever()


if __name__ == "__main__":
    main()
