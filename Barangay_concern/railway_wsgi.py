"""Railway-only entry point for Gunicorn and the remote Flask CLI."""
from ipaddress import ip_address
import os
from pathlib import Path


def configure_railway():
    # app.py initializes SQLite on import. Reject a missing mount before importing it.
    mount = os.environ.get("RAILWAY_VOLUME_MOUNT_PATH")
    db = os.environ.get("DATABASE")
    if not mount or not Path(mount).is_absolute() or not Path(mount).is_dir():
        raise RuntimeError("Attach the Railway volume at /data before starting the service.")
    if not db or not Path(db).is_absolute() or Path(db).resolve().parent != Path(mount).resolve():
        raise RuntimeError("DATABASE must be an absolute file path directly on the Railway volume.")
    if len(os.environ.get("SECRET_KEY", "").strip()) < 32:
        raise RuntimeError("Set a stable random SECRET_KEY of at least 32 characters in Railway.")
    if os.environ.setdefault("COOKIE_SECURE", "1") != "1":
        raise RuntimeError("Railway HTTPS requires COOKIE_SECURE=1.")
    os.environ["FLASK_DEBUG"] = "0"
    os.environ.setdefault("TRUST_PROXY", "1")
    os.environ.setdefault("GROQ_API_KEY", "")


def railway_client_ip(application):
    """Use only Railway edge's single X-Real-IP for the existing ProxyFix."""
    def middleware(environ, start_response):
        environ.pop("HTTP_X_FORWARDED_FOR", None)
        try:
            client = ip_address(environ.get("HTTP_X_REAL_IP", ""))
        except ValueError:
            pass  # Keep the peer address if the edge supplied no usable client IP.
        else:
            environ["HTTP_X_FORWARDED_FOR"] = str(client)
        return application(environ, start_response)
    return middleware


configure_railway()

from app import app  # noqa: E402  (configuration must precede SQLite initialization)

app.debug = False
if os.environ["TRUST_PROXY"] == "1":
    app.wsgi_app = railway_client_ip(app.wsgi_app)
