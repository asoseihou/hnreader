"""Leitura pelo celular na rede de casa. Desligado por padrão; cada aparelho entra com a chave do QR code."""
import ipaddress
import json
import secrets
import socket
import threading
from http.cookies import CookieError, SimpleCookie
from http.server import ThreadingHTTPServer
from pathlib import Path

import segno

FILE = Path(__file__).resolve().parent / "dados" / "celular.json"
COOKIE = "leitor"
lock = threading.Lock()
server = None


class Server(ThreadingHTTPServer):
    allow_reuse_address = False  # no Windows, True deixaria duas cópias do leitor na mesma porta
    lan = False


def config():
    try:
        c = json.loads(FILE.read_text("utf-8"))
        if isinstance(c["on"], bool) and len(c["key"]) >= 20:
            return c
    except (OSError, ValueError, KeyError, TypeError):
        pass
    return save(False, secrets.token_urlsafe(24))


def save(on, key):
    c = {"on": on, "key": key}
    FILE.write_text(json.dumps(c), "utf-8")
    return c


def address():
    """IP deste computador na rede local. O connect em UDP só consulta a rota; nada é enviado."""
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
        try:
            s.connect(("192.0.2.1", 9))
        except OSError as e:
            raise ValueError("Computador sem rede.") from e
        ip = s.getsockname()[0]
    if not ipaddress.ip_address(ip).is_private:
        raise ValueError("Este computador está direto na internet, sem roteador. Não é seguro ligar.")
    return ip


def start(handler, port):
    global server
    with lock:
        if server:
            return
        try:
            s = Server((address(), port), handler)
        except OSError as e:
            raise ValueError(f"Não foi possível abrir na rede: {e}") from e
        s.lan = True
        threading.Thread(target=s.serve_forever, daemon=True).start()
        server = s


def stop():
    global server
    with lock:
        if server:
            server.shutdown()
            server.server_close()
            server = None


def status():
    if not server:
        return {"on": False}
    host, port = server.server_address
    url = f"http://{host}:{port}/entrar?k={config()['key']}"
    return {"on": True, "url": url, "qr": segno.make(url, error="m").svg_data_uri(scale=6, border=3, light="#fff"), "port": port}


def key_ok(key):
    return secrets.compare_digest(key.encode(), config()["key"].encode())


def allowed(client, cookies):
    """Só aparelhos da rede local que já entraram com a chave."""
    try:
        c = SimpleCookie(cookies or "").get(COOKIE)
    except CookieError:
        return False
    return ipaddress.ip_address(client).is_private and c is not None and key_ok(c.value)
