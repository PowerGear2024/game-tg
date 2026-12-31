"""Static dev server with the game's URL layout: python dev/serve.py <port>"""
import http.server, os, sys
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
class H(http.server.SimpleHTTPRequestHandler):
    extensions_map = {**http.server.SimpleHTTPRequestHandler.extensions_map, '.js': 'text/javascript', '.mjs': 'text/javascript'}
    def translate_path(self, path):
        p = path.split('?')[0].split('#')[0].lstrip('/')
        base = ROOT if p.split('/')[0] in ('shared', 'dev', 'docs', 'assets') else os.path.join(ROOT, 'frontend')
        full = os.path.normpath(os.path.join(base, p or 'index.html'))
        return full if full.startswith(ROOT) else ROOT
    def end_headers(self):
        self.send_header('Cache-Control', 'no-store'); super().end_headers()
    def log_message(self, *a): pass
http.server.ThreadingHTTPServer(('127.0.0.1', int(sys.argv[1])), H).serve_forever()
