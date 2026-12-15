# Barangay Concern Desk • Railway deployment from GitHub

Phase 12A prepares one private GitHub repository, one Railway web service and one persistent SQLite volume. The app starts with **no local residents, reports, administrator accounts or knowledge-base entries copied to Railway**. The application creates its schema on the mounted disk. Deployment and account creation are separate actions for the operator.

## 1. Prepare a private repository

Use the prepared **railway-upload.zip** from the original project folder. It is a local snapshot of the files below. Extract it into a new empty folder outside the research workspace. Enable **View → Show → Hidden items** in Windows Explorer to check the dotfiles.

The deployment's root directory must look like this. Keep the filenames and capitalization exactly as shown.

```text
Dockerfile
.dockerignore
requirements.txt
gunicorn.conf.py
railway_wsgi.py
app.py
chat_intent.py
concern_scope.py
intake.py
knowledge.py
lifecycle.py
priority_queue.py
reliability.py
report_context.py
tracking.py
static/
    admin.css
    admin.js
    app.js
    community.svg
    favicon.png
    index.html
    logo.png
    style.css
templates/
    admin.html
```

The package also contains four support files outside the image. Keep `.gitignore`, `.env.example`, `test_railway.py` and `RAILWAY_DEPLOYMENT.md` at the repository root. The total is **28 files**. The Dockerfile installs the seven pinned direct requirements and copies an explicit list of application files. SQLite is provided by Python. No frontend build or Node runtime is needed.

1. Sign in to GitHub. Choose **New repository**, give it a name such as `barangay-concern-desk`, select **Private**, leave the initial README, license and ignore template unchecked, and create the repository.
2. On the empty repository page choose **uploading an existing file**. On an existing repository use **Add file → Upload files**. Drag the **contents** of the extracted folder into the browser, including the two subfolders. Do not drag the ZIP, its parent directory or the original project folder. Browser uploads can include ignored files if you select them.
3. Compare the staged list with the manifest above. Confirm that `Dockerfile` is in the top level and that `static/index.html` and `templates/admin.html` retain those paths. If dotfiles are missing, add them individually. Verify that `.env.example` contains no secrets. Never include `.env`, a SQLite file, backup, PDF, editor folder, screenshot, evaluation directory or credential. Cancel if the preview contains extra files.
4. Commit the reviewed files to the default branch, normally `main`. Record that branch name for Railway. Verify the repository still says **Private**. The GitHub web route needs no local Git installation. See [GitHub file upload instructions](https://docs.github.com/en/repositories/working-with-files/managing-files/adding-a-file-to-a-repository).

**Git check during preparation.** This workspace had no Git index, repository metadata or enclosing repository. The local inspection found no existing tracked files. That cannot assess any unrelated remote or past upload. In an existing clone with Git installed, use `git ls-files` and `git status --short --ignored` to inspect paths privately. Ignore rules do not remove tracked files or erase history. If a secret was previously published, revoke or rotate it before proceeding and address that repository's history privately.

## 2. Create the Railway service and disk first

1. In Railway, create a new empty project and add an **Empty Service**. Use one production environment, one region and **one replica**. Name the service, for example, `concern-desk`. Creating it empty lets you prepare storage before connecting code.
2. In the project canvas, right-click an empty area or use the command palette, select **Volume** or **Add Volume**, and attach the new volume to **this service**. Enter the mount path **`/data`**. Apply the change. The file path is **`/data/concerns.db`**. These are different settings.
3. Keep the attached volume across deployments. Railway supplies `RAILWAY_VOLUME_MOUNT_PATH` automatically. Never create this variable by hand to bypass a missing volume. A directory created inside the container would not provide persistence.
4. Leave pre-deploy commands empty. The mounted volume is available **at runtime**. Do not initialize the database while building the image or in a pre-deploy step. Check the storage and backup costs for the selected plan before proceeding.

See [Railway services](https://docs.railway.com/services) and [Railway volumes](https://docs.railway.com/volumes).

## 3. Configure Variables

Open **service → Variables**. Add the names below individually. Avoid importing the local values from `.env.example`. Use the exact uppercase spelling. Do not add surrounding quotes in the dashboard.

| Variable | Railway value | Purpose |
| --- | --- | --- |
| `DATABASE` | `/data/concerns.db` | Required absolute SQLite file on the mounted disk |
| `SECRET_KEY` | New stable random value, at least 32 characters | Required for Flask sessions and signed assessment tokens. Use a password manager to generate and retain a high-entropy value such as 64 random hex characters |
| `GROQ_API_KEY` | Private Groq key when live inference is authorized | Required for provider-backed AI. Leave unset during a no-credit deployment check. Existing local fallback and manual entry remain available |
| `GROQ_MODEL` | `openai/gpt-oss-20b` | Existing application default, unchanged |
| `COOKIE_SECURE` | `1` | Secure session cookies over HTTPS. The Railway entry point rejects insecure cookies |
| `TRUST_PROXY` | `1` | Direct Railway web ingress only. Uses the edge client IP and one forwarded scheme header |
| `FLASK_DEBUG` | `0` | Production entry point and image also disable debugging |

**Leave `PORT` unset.** Railway supplies it. No `ADMIN_PASSWORD`, `ADMIN_USERNAME`, `DATABASE_URL`, `FLASK_SECRET_KEY` or `WEB_CONCURRENCY` variable is needed. Accounts live in the SQLite officials table. Never place a password in the image, command, GitHub, issue tracker or log. Keep the same `SECRET_KEY` on ordinary redeployments. A deliberate rotation invalidates existing sessions and signed assessments.

Optional positive integers read by `intake.py` already have defaults. Leave them alone initially. Window and cooldown values are seconds.

| Variable | Default | Variable | Default |
| --- | ---: | --- | ---: |
| SUBMIT_LIMIT | 5 | SUBMIT_WINDOW | 600 |
| TRIAGE_LIMIT | 12 | TRIAGE_WINDOW | 600 |
| CHAT_LIMIT | 60 | CHAT_WINDOW | 60 |
| NETWORK_FACTOR | 12 | REPEAT_LIMIT | 4 |
| REPEAT_WINDOW | 30 | RETRY_COOLDOWN | 30 |
| SIMILAR_DAYS | 30 | | |

The Docker image disables automatic dotenv loading. For direct Railway ingress the wrapper uses a valid single `X-Real-IP` and discards the incoming forwarded IP chain before the app's existing ProxyFix. Keep direct access to the application port restricted to trusted infrastructure. Reassess proxy settings if adding another proxy or exposing a separate ingress. See [Railway's request headers](https://docs.railway.com/networking/public-networking/specs-and-limits) and [Flask proxy guidance](https://flask.palletsprojects.com/en/stable/deploying/proxy_fix/).

## 4. Connect GitHub and deploy

1. Under **service → Settings → Source**, choose **Connect Repo**. Link GitHub if prompted. Grant the Railway GitHub App access to the selected repository and select the branch from step 1. Select the repository root as the service root. Leave the Dockerfile path at its root default.
2. Railway detects `Dockerfile`. Leave custom **Build Command**, **Start Command** and **Pre-deploy Command** blank. Use `/` as the optional HTTP health check path with a 120-second startup allowance. This path serves the homepage without calling Groq. If a custom start override is unavoidable, copy the exact Gunicorn command below.
3. Review the staged volume and variables, then deploy the changes. Look for Dockerfile detection, a successful pip check, Gunicorn listening on the injected port and one worker starting. Wait for an active deployment. A startup error about the mount, database, cookie or key requires fixing that setting before retrying.
4. Do not add a public domain until initialization and admin setup are complete. Avoid enabling public access with a live Groq key until you are ready for provider usage.

The Docker build runs the following commands internally.

```sh
python -m pip install --no-cache-dir -r requirements.txt
python -m pip check
```

The image starts the following Gunicorn process.

```sh
gunicorn --config gunicorn.conf.py railway_wsgi:app
```

Gunicorn reads the numeric runtime `PORT` in Python and binds `0.0.0.0` on that port. Its fallback without `PORT` is 8000. There is no shell expansion requirement. The image uses Python 3.14 slim, one Gunicorn worker, four request threads, a 90-second worker timeout and no auto-reload. Use the production entry point consistently. Starting `app:app` directly skips the volume and key checks.

The first import creates the empty SQLite schema and runs the app's existing compatible startup migrations. Future starts reuse the file. A new database has no officials, resident reports or local knowledge articles. No copy of your development database is required.

See [Dockerfile detection](https://docs.railway.com/builds/dockerfiles), [Railway startup](https://docs.railway.com/deployments/start-command) and [health checks](https://docs.railway.com/deployments/healthchecks).

## 5. Create the first administrator privately

Use an interactive shell inside the **running Railway container** so the account is written to the mounted database. The existing command prompts twice for a hidden password and stores its hash. Running it again for the same username resets that account's password.

On Windows, install the Railway CLI using one of the [official installation options](https://docs.railway.com/cli). With Node.js and npm already installed, use the first line below. Windows OpenSSH Client must also be available. In PowerShell from the extracted repository folder, run the following commands.

```powershell
npm install -g @railway/cli
railway login
railway link
railway ssh
```

During linking, choose the correct workspace, project, production environment and service. If needed, run `railway ssh --service concern-desk` with your actual service name. Follow the first-use SSH public-key registration prompt. Keep the private key on your computer. See [linking](https://docs.railway.com/cli/link) and [Railway SSH](https://docs.railway.com/cli/ssh). A local `railway run` does not attach the deployed volume.

Inside the remote shell, run the following. Replace `chosen-user` with your chosen username. Use a unique password from a password manager, preferably at least 16 characters. The existing CLI minimum is 10.

```sh
cd /app
python -m flask --app railway_wsgi create-admin chosen-user
exit
```

This is a one-time account setup, never a startup command. Future administrators should have individual approved accounts.

## 6. Generate the public address and verify

1. Open **service → Settings → Networking → Public Networking → Generate Domain**. Use the service's detected listening port if asked. Open the generated HTTPS URL. See [Railway public networking](https://docs.railway.com/networking/public-networking).
2. Confirm the home illustration, reporting steps and public board load. A new board should be empty. Open the footer **Admin login**, verify login and logout, and confirm a signed-out visit to `/admin` returns to login.
3. With the Groq key still unset, verify local assistance or manual entry with synthetic data only in a separate test environment. Test the protected tracking dialog, receipt masking and moderation there. A submitted test creates a real row on whichever service receives it. Keep the live community database clean.
4. Confirm an ordinary redeploy retains the newly created administrator. If the app appears empty unexpectedly, stop accepting changes and check that the original volume and correct environment are selected.
5. Add `GROQ_API_KEY` through Railway Variables only when authorized to enable live requests. Applying the change redeploys the service. Do not publish logs or screenshots containing private values.

## 7. Redeploy safely

- Back up the volume before code or schema changes. Use the same service, environment, mount and stable secrets. Upload only reviewed changed source files to their original GitHub paths. If replacing the whole snapshot, first rebuild the allowlisted package from your latest source. Keep local edits and admin records out of browser uploads.
- A connected branch normally deploys on commit. If automatic deployments are disabled, use **Deploy Latest Commit**. For a retry of an existing revision, use **Redeploy** on its deployment. Check logs, the homepage, administrator login and expected persistence. See [GitHub autodeploy controls](https://docs.railway.com/deployments/github-autodeploys).
- SQLite serializes writes. Four request threads can overlap reads and provider waits, but concurrent writes may wait or fail under load. Rate counters are in memory and restart with the worker. A mounted service can experience brief downtime during redeployment. Keep one replica and one worker. Before scaling, plan a migration to a shared database and shared rate-limit state.
- A code rollback does not restore data or undo schema migrations. Check backward compatibility and the database backup before rolling back.

## 8. Back up and recover

1. Open the attached service's **Backups** tab. Verify that backups are available, review price and retention, enable an appropriate schedule such as daily, and make a manual backup before upgrades. Record the time, environment and application revision. Confirm that the backup completed.
2. For an additional consistent SQLite snapshot, use the following optional command in **Railway SSH**. It requires enough volume space for a second database. It uses SQLite's backup API and checks the copy. A file on the same volume is not an independent backup.

```sh
cd /app
python - <<'PY'
import sqlite3
from pathlib import Path
from datetime import datetime, timezone
from contextlib import closing
source = Path("/data/concerns.db")
if not source.is_file():
    raise FileNotFoundError("Check the volume and DATABASE before backing up")
snapshot = source.with_name("backup-" + datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%S%fZ") + ".db")
snapshot.touch(mode=0o600, exist_ok=False)
with closing(sqlite3.connect(source.as_uri() + "?mode=ro", uri=True)) as src, closing(sqlite3.connect(snapshot)) as dst:
    src.backup(dst)
    if dst.execute("PRAGMA quick_check").fetchone() != ("ok",):
        raise RuntimeError("Snapshot verification failed")
print(snapshot.name)
PY
```

3. Treat snapshots as sensitive. If policy permits a separate copy, use the linked CLI's [volume file commands](https://docs.railway.com/cli/volume) from an authorized machine with encrypted storage. The volume root is `/` in those commands. Keep backups outside GitHub and general-purpose sync folders. Never copy the live SQLite file while it is being written. Monitor free space and follow your retention policy.
4. To recover, arrange a maintenance window, stop new submissions, record the latest state and select the correct environment. In **Backups**, choose a known-good timestamp and **Restore**. Review the staged volume change and select **Deploy**. The previous volume remains unmounted for review. Keep it until recovery is verified. Restoring an old snapshot can lose later writes.
5. Confirm `DATABASE=/data/concerns.db`, the mount, the matching app version, admin access and permitted report history. Test recovery periodically in an isolated setting using synthetic data. Never wipe the original volume as a recovery step. Railway documents same-project and same-environment restore restrictions in [volume backups](https://docs.railway.com/volumes/backups).

## 9. Local development and verification

From the original project root, use the existing virtual environment. Local `app.py` still uses `DATABASE` from your environment or the original local `concerns.db`. Keep local and hosted databases separate. Do not put Railway's absolute path in the local .env.

```powershell
.\.venv\Scripts\Activate.ps1
py -m flask --app app run --debug
```

For a new checkout create the virtual environment first with `py -m venv .venv` and install dependencies with `.\.venv\Scripts\python.exe -m pip install -r requirements.txt`. Copy the blank example to .env only if no .env already exists. To verify packaging and fresh storage without starting the development server, run the deployment tests.

```powershell
.\.venv\Scripts\python.exe -B -m unittest -v test_railway
```

The test stages only the Dockerfile's explicitly copied inputs in a temporary directory. It uses synthetic records and mocked Groq transport. The real Gunicorn listener test runs on Unix. Native Windows skips it because [Gunicorn requires a Unix environment](https://flask.palletsprojects.com/en/stable/deploying/gunicorn/). On a Linux machine with the virtual environment activated, run `python -m unittest -v test_railway` to exercise that listener as well.

## Quick troubleshooting

| Symptom | Check |
| --- | --- |
| Startup refuses storage | Attach the correct volume to this service at /data. Set DATABASE to /data/concerns.db. Leave the automatic mount variable alone. |
| Missing key or cookie startup error | Set the private SECRET_KEY and COOKIE_SECURE=1 in production Variables. |
| Bad gateway or failed healthcheck | Remove conflicting start or port overrides. Inspect Gunicorn startup and confirm the domain targets its port. |
| Cannot stay signed in | Use HTTPS, keep the secret stable and verify secure cookies and the correct environment. |
| AI unavailable | Check the configured key and model privately. Manual reporting and local fallback remain available. |
| Empty board | A new database starts empty. Submitted reports require explicit privacy approval before publication. |
| Unexpected database locks | Check free storage, competing writers and replica count. Keep backups and consider a shared database if sustained concurrent writes are required. |
