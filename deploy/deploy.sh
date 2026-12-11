#!/usr/bin/env bash
# Deploy one released version: deploy/deploy.sh <tag>   (tag: sha-<12 hex> or main).
# Used by the GitHub workflow over SSH (forced command in authorized_keys, the tag arrives in
# SSH_ORIGINAL_COMMAND) and by the owner by hand. Steps: lock, validate the tag, check out that
# commit, pull images, back up + migrate when there are new migrations, up -d, health check,
# roll back to the previous good tag on failure. Migrations are never rolled back: keep them
# compatible with the previous code (docs/DEPLOY.md).
set -euo pipefail

SELF="$(readlink -f "${BASH_SOURCE[0]}")"
DEPLOY_DIR="${DEPLOY_DIR:-$(dirname "$(dirname "$SELF")")}"
STATE_DIR="${STATE_DIR:-$DEPLOY_DIR/.deploy-state}"
HEALTH_TIMEOUT="${HEALTH_TIMEOUT:-180}"
HEALTH_INTERVAL="${HEALTH_INTERVAL:-5}"
KEEP_VERSIONS=3
IMAGES=(cinemate-app cinemate-scheduler cinemate-frontend)
REGISTRY="${REGISTRY:-ghcr.io/bobrovpavel}"

log() { echo "deploy: $*"; }
die() { echo "deploy FAILED: $*" >&2; exit 1; }

dc() {
    docker compose -f docker-compose.yml -f docker-compose.prod.yml "$@"
}

domain() {
    if [ -n "${DOMAIN:-}" ]; then
        echo "$DOMAIN"
    elif [ -f .env ]; then
        sed -n 's/^DOMAIN=//p' .env | tail -n 1 | tr -d '"' | tr -d "'"
    fi
}

healthy() {
    local dom api_id status
    dom="$(domain)"
    [ -n "$dom" ] || { echo "DOMAIN is not set" >&2; return 1; }
    api_id="$(dc ps -q api 2> /dev/null | head -n 1)"
    [ -n "$api_id" ] || return 1
    status="$(docker inspect -f '{{.State.Health.Status}}' "$api_id" 2> /dev/null || true)"
    [ "$status" = healthy ] || return 1
    curl -fsS -o /dev/null --max-time 10 "https://$dom/api/health" || return 1
    curl -fsS -o /dev/null --max-time 10 "https://$dom/" || return 1
}

wait_healthy() {
    local waited=0
    while ! healthy; do
        if [ "$waited" -ge "$HEALTH_TIMEOUT" ]; then
            return 1
        fi
        sleep "$HEALTH_INTERVAL"
        waited=$((waited + HEALTH_INTERVAL))
    done
}

changed() { # changed <path>: did the file differ between the old and the new commit?
    ! git diff --quiet "$old_commit" "$new_commit" -- "$1"
}

prune_images() {
    local keep image tag
    keep="$(tac "$STATE_DIR/history" | awk '!seen[$1]++ {print $1}' | head -n "$KEEP_VERSIONS")"
    for image in "${IMAGES[@]}"; do
        docker image ls --format '{{.Tag}}' "$REGISTRY/$image" 2> /dev/null | grep -E '^sha-' |
            while read -r tag; do
                grep -qxF "$tag" <<< "$keep" || docker image rm "$REGISTRY/$image:$tag" > /dev/null 2>&1 || true
            done || true
    done
}

main() {
    local tag="${1:-${SSH_ORIGINAL_COMMAND:-}}"
    if [[ ! "$tag" =~ ^(sha-[0-9a-f]{12}|main)$ ]]; then
        die "invalid tag (expected sha-<12 hex> or main)"
    fi

    mkdir -p "$STATE_DIR"
    exec 9> "$STATE_DIR/deploy.lock"
    flock -n 9 || die "another deploy is running"

    cd "$DEPLOY_DIR"
    git fetch --quiet origin main || die "git fetch failed"
    if [ "$tag" = main ]; then
        new_commit="$(git rev-parse --verify origin/main^{commit})"
    else
        new_commit="$(git rev-parse --verify --quiet "${tag#sha-}^{commit}")" ||
            die "commit ${tag#sha-} is unknown"
    fi
    git merge-base --is-ancestor "$new_commit" origin/main || die "$tag is not in origin/main"

    old_commit="$(git rev-parse HEAD)"
    prev_tag=""
    prev_commit=""
    if [ -s "$STATE_DIR/current" ]; then
        read -r prev_tag prev_commit < "$STATE_DIR/current"
    fi

    # Only the tracked files move; .env, data/ and backups/ are untouched (no git clean).
    git reset --hard --quiet "$new_commit"
    export CINEMATE_TAG="$tag"

    restore_checkout() { git reset --hard --quiet "$old_commit"; }

    log "deploying $tag ($new_commit), was ${prev_tag:-unknown}"
    if ! dc --profile tools pull api app scheduler frontend; then
        restore_checkout
        die "image pull failed; the running site was not touched"
    fi

    if ! git diff --quiet "$old_commit" "$new_commit" -- migrations/versions; then
        log "new migrations: backing up before migrate"
        if ! dc exec -T scheduler flock -n /tmp/backup.lock bash /app/deploy/backup.sh; then
            restore_checkout
            die "backup failed; migrate was not run, the running site was not touched"
        fi
        if ! dc --profile tools run --rm -T app migrate; then
            restore_checkout
            die "migrate failed; containers were not restarted"
        fi
    fi

    dc up -d --remove-orphans || log "up -d reported an error"
    if changed deploy/Caddyfile; then
        dc up -d --force-recreate --no-deps caddy || true
    fi
    if changed deploy/crontab; then
        dc restart scheduler || true
    fi

    if wait_healthy; then
        # `main` is a moving alias: remember the immutable tag so a rollback gets the same image.
        local good_tag="sha-${new_commit:0:12}"
        echo "$good_tag $new_commit" > "$STATE_DIR/current"
        echo "$good_tag $new_commit" >> "$STATE_DIR/history"
        prune_images
        log "OK: $tag ($new_commit) is live"
        return 0
    fi

    echo "deploy FAILED: health check did not pass within ${HEALTH_TIMEOUT}s" >&2
    if [ -z "$prev_tag" ]; then
        echo "deploy: no previous good tag, cannot roll back" >&2
        return 1
    fi
    echo "deploy: rolling back to $prev_tag" >&2
    old_commit="$new_commit"
    new_commit="$prev_commit"
    git reset --hard --quiet "$prev_commit"
    export CINEMATE_TAG="$prev_tag"
    dc up -d --remove-orphans || true
    if changed deploy/Caddyfile; then
        dc up -d --force-recreate --no-deps caddy || true
    fi
    if changed deploy/crontab; then
        dc restart scheduler || true
    fi
    if wait_healthy; then
        echo "deploy: rolled back to $prev_tag, site is healthy" >&2
    else
        echo "deploy: rollback to $prev_tag is NOT healthy either, check the server" >&2
    fi
    return 1
}

main "$@"
exit $?
