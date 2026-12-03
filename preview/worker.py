"""Render one page from an uploaded document. Run in the isolated preview service."""
import collections
import hashlib
import http.server
import os
from pathlib import Path
import re
import socketserver
import subprocess
import tempfile
import threading
import time
import zipfile


MAX_FILE = 20 * 1024 * 1024
MAX_PDF = 64 * 1024 * 1024
OFFICE = {'docx': 'word/document.xml', 'pptx': 'ppt/presentation.xml', 'xlsx': 'xl/workbook.xml'}
slots = threading.BoundedSemaphore(2)
cache = collections.OrderedDict()
cache_lock = threading.Lock()


class InvalidDocument(Exception):
    pass


def cached_pdf(key, pdf=None):
    now = time.monotonic()
    with cache_lock:
        while cache and next(iter(cache.values()))[0] < now - 300:
            cache.popitem(last=False)
        if key is None:
            return None
        entry = cache.pop(key, None)
        if pdf is None and entry is None:
            return None
        value = pdf if pdf is not None else entry[1]
        cache[key] = (now, value)
        while len(cache) > 6 or sum(len(v[1]) for v in cache.values()) > MAX_PDF:
            cache.popitem(last=False)
        return value


def execute(args, folder, timeout):
    env = {'PATH': os.defpath + ':/usr/local/bin', 'HOME': str(folder), 'TMPDIR': str(folder),
           'LANG': 'C.UTF-8', 'LC_ALL': 'C', 'SAL_USE_VCLPLUGIN': 'svp'}
    return subprocess.run(args, cwd=folder, env=env, stdin=subprocess.DEVNULL,
                          stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, check=True, timeout=timeout).stdout


def prepare_pdf(folder, kind, data):
    pdf_path = folder / 'source.pdf'
    if kind == 'pdf':
        if b'%PDF-' not in data[:1024]:
            raise InvalidDocument()
        pdf_path.write_bytes(data)
        return pdf_path
    key = (kind, hashlib.sha256(data).digest())
    saved = cached_pdf(key)
    if saved is not None:
        pdf_path.write_bytes(saved)
        return pdf_path
    source = folder / ('source.' + kind)
    source.write_bytes(data)
    with zipfile.ZipFile(source) as package:
        entries = package.infolist()
        if len(entries) > 16000 or sum(f.file_size for f in entries) > 256 * 1024 * 1024:
            raise InvalidDocument()
        if OFFICE[kind] not in package.namelist() or any(f.filename.lower().endswith('/vbaproject.bin') for f in entries):
            raise InvalidDocument()
    profile = folder / 'profile'
    user = profile / 'user'
    user.mkdir(parents=True)
    (user / 'registrymodifications.xcu').write_text(
        '<oor:items xmlns:oor="http://openoffice.org/2001/registry">'
        '<item oor:path="/org.openoffice.Office.Common/Security/Scripting">'
        '<prop oor:name="MacroSecurityLevel" oor:op="fuse"><value>3</value></prop></item></oor:items>')
    execute(['libreoffice', '-env:UserInstallation=' + profile.as_uri(), '--headless', '--nologo',
             '--nodefault', '--norestore', '--nofirststartwizard', '--convert-to', 'pdf',
             '--outdir', str(folder), str(source)], folder, 40)
    if not pdf_path.is_file() or not 0 < pdf_path.stat().st_size <= MAX_PDF:
        raise InvalidDocument()
    cached_pdf(key, pdf_path.read_bytes())
    return pdf_path


class Handler(http.server.BaseHTTPRequestHandler):
    def log_message(self, *_):
        pass

    def reply(self, status, body, mime='text/plain; charset=utf-8', pages=None):
        if isinstance(body, str):
            body = body.encode()
        self.send_response(status)
        self.send_header('Content-Type', mime)
        self.send_header('Content-Length', str(len(body)))
        if pages is not None:
            self.send_header('X-Preview-Pages', str(pages))
        self.end_headers()
        self.wfile.write(body)

    def do_POST(self):
        match = re.fullmatch(r'/page/(pdf|docx|pptx|xlsx)/([1-9][0-9]{0,5})', self.path)
        if not match:
            return self.reply(400, '页码或文档格式无效')
        length = self.headers.get('Content-Length', '')
        if not length.isdecimal() or not 0 < int(length) <= MAX_FILE:
            return self.reply(422, '没有可预览的文件内容')
        if not slots.acquire(timeout=3):
            return self.reply(503, '预览服务繁忙，请稍后重试')
        try:
            self.connection.settimeout(15)
            data = self.rfile.read(int(length))
            if len(data) != int(length):
                raise InvalidDocument()
            kind, number = match.groups()
            with tempfile.TemporaryDirectory(prefix='relay-page-') as directory:
                folder = Path(directory)
                pdf = prepare_pdf(folder, kind, data)
                info = execute(['pdfinfo', str(pdf)], folder, 8)
                count = re.search(rb'^Pages:\s+(\d+)\s*$', info, re.MULTILINE)
                if not count or not int(count[1]):
                    raise InvalidDocument()
                pages = int(count[1])
                if int(number) > pages:
                    return self.reply(404, '超出文档页数')
                execute(['pdftoppm', '-f', number, '-l', number, '-singlefile', '-scale-to', '1800',
                         '-png', str(pdf), str(folder / 'page')], folder, 15)
                page = folder / 'page.png'
                if not page.is_file() or not 0 < page.stat().st_size <= 15 * 1024 * 1024:
                    raise InvalidDocument()
                self.reply(200, page.read_bytes(), 'image/png', pages)
        except (BrokenPipeError, ConnectionResetError):
            pass
        except subprocess.TimeoutExpired:
            self.reply(504, '生成预览超时，可以重试或下载原件')
        except (InvalidDocument, zipfile.BadZipFile, subprocess.CalledProcessError, OSError, ValueError):
            self.reply(422, '无法生成预览。文件可能受密码保护、已损坏或格式不受支持。')
        finally:
            slots.release()


class Server(socketserver.ThreadingMixIn, socketserver.UnixStreamServer):
    daemon_threads = True
    def service_actions(self):
        cached_pdf(None)


if __name__ == '__main__':
    address = Path(os.environ.get('RELAY_PREVIEW_SOCKET', '/run/relay-preview/worker.sock'))
    if address.is_socket():
        address.unlink()
    with Server(str(address), Handler) as server:
        address.chmod(0o660)
        server.serve_forever(poll_interval=5)
