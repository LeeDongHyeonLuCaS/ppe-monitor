"""로컬 미리보기 서버 (Node 없이). 브라우저 캐시를 막아서 파일을 고치면 새로고침만으로 반영된다.

    python serve.py            # http://localhost:5173
    python serve.py 8080       # 다른 포트
"""
import sys
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path


class NoCacheHandler(SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def log_message(self, fmt, *args):      # 1초마다 찍히는 요청 로그는 생략
        pass


port = int(sys.argv[1]) if len(sys.argv) > 1 else 5173
handler = partial(NoCacheHandler, directory=str(Path(__file__).resolve().parent))
with ThreadingHTTPServer(("127.0.0.1", port), handler) as httpd:
    print(f"PPE 모니터  http://localhost:{port}   (종료 Ctrl+C)")
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        pass
