FROM python:3.14-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    FLASK_DEBUG=0 \
    FLASK_SKIP_DOTENV=1 \
    PYTHON_DOTENV_DISABLED=1

WORKDIR /app
COPY requirements.txt ./
RUN python -m pip install --no-cache-dir -r requirements.txt && python -m pip check

COPY app.py chat_intent.py concern_scope.py intake.py knowledge.py lifecycle.py priority_queue.py reliability.py report_context.py tracking.py ./
COPY railway_wsgi.py gunicorn.conf.py ./
COPY static/admin.css static/admin.js static/app.js static/community.svg static/favicon.png static/index.html static/logo.png static/style.css ./static/
COPY templates/admin.html ./templates/

# Railway attaches /data only at runtime. Never initialize SQLite during the build.
CMD ["gunicorn", "--config", "gunicorn.conf.py", "railway_wsgi:app"]
