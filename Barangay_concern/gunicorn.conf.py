"""Gunicorn reads Railway's runtime PORT without shell interpolation."""
import os

port = int(os.environ.get("PORT", "8000"))
if not 1 <= port <= 65535:
    raise ValueError("PORT must be between 1 and 65535")

bind = f"0.0.0.0:{port}"
# Keep all process-local limiters together while allowing concurrent AI requests.
workers = 1
worker_class = "gthread"
threads = 4
timeout = 90
graceful_timeout = 30
reload = False
