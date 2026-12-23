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
# age comes from the official release, not apt: Debian's 1.1.x has no post-quantum keys (age1pq1...).
FROM app AS scheduler
ARG SUPERCRONIC_VERSION=v0.2.33
ARG SUPERCRONIC_SHA256_AMD64=feefa310da569c81b99e1027b86b27b51e6ee9ab647747b49099645120cfc671
ARG SUPERCRONIC_SHA256_ARM64=f1f8585c66de020fef494dd636058f99949d108f569fef00016a1c8b9eb145b3
ARG AGE_VERSION=v1.4.0
ARG AGE_SHA256_AMD64=63d2f666efd5456eff86c956449ecb322f2b6eb6c5a5af4714ebb318650867cd
ARG AGE_SHA256_ARM64=2d6f8a8c3eb30f365103993601a71fce71e57eeccf6a4c43c42192f899eab436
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
    apt-get install -y --no-install-recommends postgresql-client-16; \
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
    case "$arch" in \
        amd64) age_sha="$AGE_SHA256_AMD64" ;; \
        arm64) age_sha="$AGE_SHA256_ARM64" ;; \
    esac; \
    tmp="$(mktemp -d)"; \
    curl -fsSL -o "$tmp/age.tar.gz" \
        "https://github.com/FiloSottile/age/releases/download/${AGE_VERSION}/age-${AGE_VERSION}-linux-${arch}.tar.gz"; \
    echo "${age_sha}  $tmp/age.tar.gz" | sha256sum -c -; \
    tar -xzf "$tmp/age.tar.gz" -C "$tmp"; \
    install -m 0755 "$tmp/age/age" /usr/local/bin/age; \
    age --version; \
    "$tmp/age/age-keygen" -pq -o "$tmp/pq.key" 2>/dev/null; \
    echo probe > "$tmp/plain"; \
    age -r "$("$tmp/age/age-keygen" -y "$tmp/pq.key")" -o "$tmp/plain.age" "$tmp/plain"; \
    test "$(age -d -i "$tmp/pq.key" "$tmp/plain.age")" = probe; \
    "$tmp/age/age-keygen" -o "$tmp/x.key" 2>/dev/null; \
    age -r "$("$tmp/age/age-keygen" -y "$tmp/x.key")" -o "$tmp/x.age" "$tmp/plain"; \
    test "$(age -d -i "$tmp/x.key" "$tmp/x.age")" = probe; \
    rm -rf "$tmp"; \
    apt-get purge -y --auto-remove gnupg; \
    rm -rf /var/lib/apt/lists/*
RUN pip install --no-cache-dir ".[offsite]"
USER cinemate

# Keep this stage last: a plain `docker build .` (the api and app services) builds the app image.
FROM app
