FROM python:3.12-slim AS app

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    CINEMATE_MIGRATIONS_DIR=/app/migrations

WORKDIR /app

COPY pyproject.toml alembic.ini ./
COPY cinemate ./cinemate
COPY migrations ./migrations
RUN pip install --no-cache-dir ".[postgres]"

RUN useradd --create-home --uid 10001 cinemate \
    && mkdir -p /app/data \
    && chown cinemate:cinemate /app/data
USER cinemate

ENTRYPOINT ["cinemate"]

# Production scheduler (docker-compose.prod.yml, docs/DEPLOY.md): the app image plus supercronic
# and the PostgreSQL 16 client (same major version as the server) for pg_dump / pg_restore.
FROM app AS scheduler
ARG SUPERCRONIC_VERSION=v0.2.33
ARG SUPERCRONIC_SHA256_AMD64=feefa310da569c81b99e1027b86b27b51e6ee9ab647747b49099645120cfc671
ARG SUPERCRONIC_SHA256_ARM64=f1f8585c66de020fef494dd636058f99949d108f569fef00016a1c8b9eb145b3
USER root
RUN set -eux; \
    apt-get update; \
    apt-get install -y --no-install-recommends ca-certificates curl gnupg; \
    install -d /usr/share/postgresql-common/pgdg; \
    curl -fsSL -o /usr/share/postgresql-common/pgdg/apt.postgresql.org.asc \
        https://www.postgresql.org/media/keys/ACCC4CF8.asc; \
    . /etc/os-release; \
    echo "deb [signed-by=/usr/share/postgresql-common/pgdg/apt.postgresql.org.asc] https://apt.postgresql.org/pub/repos/apt ${VERSION_CODENAME}-pgdg main" \
        > /etc/apt/sources.list.d/pgdg.list; \
    apt-get update; \
    apt-get install -y --no-install-recommends postgresql-client-16 age; \
    arch="$(dpkg --print-architecture)"; \
    case "$arch" in \
        amd64) sha="$SUPERCRONIC_SHA256_AMD64" ;; \
        arm64) sha="$SUPERCRONIC_SHA256_ARM64" ;; \
        *) echo "unsupported architecture: $arch" >&2; exit 1 ;; \
    esac; \
    curl -fsSL -o /usr/local/bin/supercronic \
        "https://github.com/aptible/supercronic/releases/download/${SUPERCRONIC_VERSION}/supercronic-linux-${arch}"; \
    echo "${sha}  /usr/local/bin/supercronic" | sha256sum -c -; \
    chmod 0755 /usr/local/bin/supercronic; \
    apt-get purge -y --auto-remove gnupg; \
    rm -rf /var/lib/apt/lists/*
RUN pip install --no-cache-dir ".[offsite]"
USER cinemate

# Keep this stage last: a plain `docker build .` (the api and app services) builds the app image.
FROM app
