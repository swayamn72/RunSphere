# syntax=docker/dockerfile:1
#
# RunSphere ML image. Not deployed: ADR-0013 keeps ML off at launch.
# Build from the repository root:  docker build -t runsphere-ml services/ml

FROM python:3.12-slim
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 ML_ARTIFACT_DIR=/data/artifacts
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY src/ src/
RUN useradd --system --uid 1001 ml && mkdir -p /data/artifacts && chown -R ml /data
USER ml
EXPOSE 8081
# One process: training is limited to one at a time by a lock inside it.
CMD ["sh", "-c", "exec uvicorn src.server:create_app --factory --host 0.0.0.0 --port ${PORT:-8081}"]
