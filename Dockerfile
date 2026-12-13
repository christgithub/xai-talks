FROM python:3.13-slim

ENV PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    API_PORT=8081

WORKDIR /app

RUN pip install --no-cache-dir flask mysql-connector-python

COPY api ./api

EXPOSE 8081

CMD ["python", "-m", "api.http.server"]
