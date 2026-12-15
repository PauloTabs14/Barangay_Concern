"""Verify the Railway image inputs in an isolated directory. No live AI calls."""
import json
import os
from pathlib import Path
import runpy
import secrets
import shutil
import socket
import sqlite3
import subprocess
import sys
import tempfile
import time
import unittest
import urllib.request
from contextlib import closing
from unittest.mock import patch

ROOT = Path(__file__).resolve().parent
DOCKER = (ROOT / "Dockerfile").read_text(encoding="utf-8").splitlines()
COMMAND = json.loads(next(line[4:] for line in DOCKER if line.startswith("CMD ")))


class RailwayTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.source = Path(temp.name) / "app"
        self.mount = Path(temp.name) / "data"
        self.source.mkdir()
        self.mount.mkdir()
        self.database = self.mount / "concerns.db"
        for line in DOCKER:
            if line.startswith("COPY "):
                *files, target = line.split()[1:]
                folder = self.source / target
                folder.mkdir(exist_ok=True)
                for filename in files:
                    self.assertNotIn(filename, {".env", "concerns.db"})
                    shutil.copyfile(ROOT / filename, folder / Path(filename).name)
        self.env = {k: os.environ[k] for k in ("PATH", "SYSTEMROOT", "TEMP", "TMP", "HOME") if k in os.environ}
        self.env.update(DATABASE=str(self.database), RAILWAY_VOLUME_MOUNT_PATH=str(self.mount),
                        SECRET_KEY=secrets.token_hex(32), GROQ_API_KEY="", COOKIE_SECURE="1",
                        TRUST_PROXY="1", FLASK_DEBUG="0", PYTHON_DOTENV_DISABLED="1",
                        FLASK_SKIP_DOTENV="1", PYTHONDONTWRITEBYTECODE="1")

    def invoke(self, *args, inputs=None, success=True, **variables):
        result = subprocess.run([sys.executable, "-B", *args], cwd=self.source,
                                env={**self.env, **variables}, input=inputs, capture_output=True,
                                text=True, timeout=60)
        self.assertEqual(result.returncode == 0, success, result.stderr if success else "Unexpected startup")
        return result

    def test_gunicorn_config(self):
        self.assertEqual(COMMAND, ["gunicorn", "--config", "gunicorn.conf.py", "railway_wsgi:app"])
        for port in ("8831", "38557"):
            with patch.dict(os.environ, PORT=port):
                cfg = runpy.run_path(str(self.source / COMMAND[2]))
                self.assertEqual(cfg["bind"], "0.0.0.0:"+port)
                self.assertEqual((cfg["workers"],cfg["threads"],cfg["reload"]), (1,4,False))
        with patch.dict(os.environ, PORT="0"), self.assertRaises(ValueError):
            runpy.run_path(str(self.source / COMMAND[2]))

    def test_reject_unsafe_start_before_sqlite(self):
        for config in (dict(SECRET_KEY=""), dict(RAILWAY_VOLUME_MOUNT_PATH=""),
                       dict(DATABASE="concerns.db"), dict(COOKIE_SECURE="0"),
                       dict(DATABASE=str(self.source/"wrong.db"))):
            result = self.invoke("-c","import railway_wsgi",success=False,**config)
            self.assertIn("RuntimeError:",result.stderr)
            self.assertFalse(self.database.exists())
            self.assertFalse(list(self.source.glob("*.db")))

    def test_fresh_mount_mocked_triage_and_restart(self):
        self.invoke("-c", "import railway_wsgi; assert not railway_wsgi.app.debug", FLASK_DEBUG="1")
        with closing(sqlite3.connect(self.database)) as db:
            for table in ("concerns","officials"):
                self.assertEqual(db.execute("SELECT count(*) FROM "+table).fetchone()[0],0)
        password = secrets.token_hex(16)
        # Click's Windows password prompt reads the console instead of redirected stdin.
        self.invoke("-c", r'''
import sys
from railway_wsgi import app
result = app.test_cli_runner().invoke(args=["create-admin", "reviewer"], input=sys.stdin.read())
assert result.exit_code == 0
''', inputs=password+"\n"+password+"\n")
        # A new interpreter loads the deployed files with the same mount after account creation.
        self.invoke("-c", r'''
import sys, json, os
from pathlib import Path
from unittest.mock import patch
import httpx
from groq import Groq
from railway_wsgi import app
import app as backend

assert not app.debug and app.config["SESSION_COOKIE_SECURE"]
assert backend.GROQ_MODEL == "openai/gpt-oss-20b"
app.config["TESTING"] = True
c = app.test_client()
url = "https://desk.invalid"
for file in Path("static").iterdir():
    with c.get("/"+file.name, base_url=url) as response:
        assert response.status_code == 200 and response.data == file.read_bytes()
with c.get("/", base_url=url) as response:
    assert response.status_code == 200 and b'chatLaunch' in response.data
assert c.get("/safety.js", base_url=url).status_code == 200
assert c.get("/admin", base_url=url).status_code == 302
assert c.get("/api/concerns?public=1", base_url=url).json == []
def post(path, **fields):
    return c.post("/api/"+path, json=fields, base_url=url)

calls = []
def fake(request):
    request_data = json.loads(request.content)
    calls.append(request_data["model"])
    prediction = dict(category="ilaw",subcategory="streetlight_out",urgency="katamtaman",
                      title="Sirang ilaw",summary="Hindi gumagana ang streetlight.",
                      urgency_reason="Madilim ang daan.",tips=[],emergency=False,
                      needs_clarification=False,multiple_concerns=False,clarification_message="")
    return httpx.Response(200,json=dict(id="fixture",object="chat.completion",created=1,
        model=backend.GROQ_MODEL,choices=[dict(index=0,finish_reason="stop",
        message=dict(role="assistant",content=json.dumps(prediction)))]))

story = "Tatlong araw nang sira ang streetlight sa Ilaya."
with Groq(api_key="unused-test-value", http_client=httpx.Client(transport=httpx.MockTransport(fake))) as mock:
    with patch.object(backend,"get_client",return_value=mock):
        triage = post("ai/triage",story=story)
        assert calls == [backend.GROQ_MODEL] and triage.status_code == 200
        assert triage.json["category"] == "ilaw" and triage.json["location"] == "Ilaya"
assert post("ai/triage",story=story).json["fallback"]["category"] == "ilaw"
assert post("ai/ask",format="json",messages=[dict(role="user",content="Paano mag-report ng concern?")]).status_code == 200
saved = post("concerns",title="Sirang ilaw sa Ilaya",detail=story,category="ilaw",
             urgency="katamtaman",location="Ilaya",phone="09170000000",hideName=True)
assert saved.status_code == 201
ticket = saved.json["ticket"]
assert c.get("/api/concerns?public=1",base_url=url).json == []
assert post("concerns/track",ticket=ticket,code="invalid").status_code == 401
assert post("concerns/track",ticket=ticket,code=saved.json["trackingCode"]).json["status"]=="natanggap"
login = c.post("/api/login",json=dict(username="reviewer",password=sys.stdin.read()),
               headers={"X-Real-IP":"192.0.2.42","X-Forwarded-For":"192.0.2.33"},base_url=url)
assert login.status_code == 200 and "Secure" in login.headers["Set-Cookie"]
assert ("login","192.0.2.42") in backend._hits
assert c.get("/admin",base_url=url).status_code == 200
assert c.get("/api/concerns?public=1",base_url=url).json == []
assert post("logout").status_code == 200
''', inputs=password)
        self.invoke("-c","import railway_wsgi")
        with closing(sqlite3.connect(self.database)) as db:
            self.assertEqual(db.execute("PRAGMA quick_check").fetchone()[0],"ok")
            for table in ("concerns","officials"):
                self.assertEqual(db.execute("SELECT count(*) FROM "+table).fetchone()[0],1)
        self.assertFalse(list(self.source.glob("*.db")))

    @unittest.skipUnless(os.name == "posix", "Gunicorn requires a Unix runtime")
    def test_real_gunicorn(self):
        with socket.socket() as sock:
            sock.bind(("127.0.0.1",0))
            port = sock.getsockname()[1]
        server = subprocess.Popen(COMMAND, cwd=self.source, env={**self.env,"PORT":str(port)})
        try:
            for _ in range(100):
                self.assertIsNone(server.poll())
                try:
                    with urllib.request.urlopen(f"http://127.0.0.1:{port}/",timeout=2) as response:
                        self.assertEqual(response.status,200)
                        return
                except OSError:
                    time.sleep(.1)
            self.fail("Gunicorn did not become ready")
        finally:
            server.terminate()
            server.wait(timeout=35)
