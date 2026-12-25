#!/usr/bin/env bash
# Deploy one released version: deploy/deploy.sh <tag> [force]   (tag: sha-<12 hex> or main).
# `main` becomes sha-<12> of origin/main at once; a missing image stops the deploy before any change.
# Used by the GitHub workflow over SSH (forced command in authorized_keys, the same words arrive
# in SSH_ORIGINAL_COMMAND) and by the owner by hand. Deploys only go forward: a commit that is
# already live or older than the live one is skipped (exit 0, nothing touched) unless the second
# word is exactly `force` (manual rollback or redeploy). Steps: lock (waits for a running deploy),
# validate the command, skip if not newer, check out that commit, pull images,
# back up + migrate when there are new migrations, up -d, health check,
# roll back to the previous good tag on failure. The running version is also tagged locally as
# `deployed`, the default of CINEMATE_TAG in docker-compose.prod.yml. Migrations are never rolled back: keep them
# compatible with the previous code (docs/DEPLOY.md).
set -euo pipefail

SELF="$(readlink -f "${BASH_SOURCE[0]}")"
DEPLOY_DIR="${DEPLOY_DIR:-$(dirname "$(dirname "$SELF")")}"
STATE_DIR="${STATE_DIR:-$DEPLOY_DIR/.deploy-state}"
HEALTH_TIMEOUT="${HEALTH_TIMEOUT:-180}"
HEALTH_INTERVAL="${HEALTH_INTERVAL:-5}"
LOCK_WAIT="${DEPLOY_LOCK_WAIT:-1000}"
KEEP_VERSIONS=3
IMAGES=(cinemate-app cinemate-scheduler cinemate-frontend)
REGISTRY="${REGISTRY:-ghcr.io/bobrovpavel}"

log() { echo "deploy: $*"; }
die() { echo "deploy FAILED: $*" >&2; exit 1; }

# env_value NAME: the value from the environment, else from .env (empty if neither has it)
env_value() {
    local name="$1"
    if [ -n "${!name:-}" ]; then
        echo "${!name}"
    elif [ -f .env ]; then
        sed -n "s/^[[:space:]]*\\(export[[:space:]]\\{1,\\}\\)\\{0,1\\}$name=//p" .env | tail -n 1 | tr -d '"' | tr -d "'"
    fi
}

# Umami is optional: its containers (compose profile `analytics`) start only when both secrets are set.
analytics_args() {
    if [ -n "$(env_value UMAMI_DB_PASSWORD)" ] && [ -n "$(env_value UMAMI_APP_SECRET)" ]; then
        echo "--profile analytics"
    fi
}

dc() {
    # shellcheck disable=SC2046
    docker compose -f docker-compose.yml -f docker-compose.prod.yml $(analytics_args) "$@"
}

domain() { env_value DOMAIN; }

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

# Point the local tag `deployed` at the images of a version that is now running, so manual
# `$DC ...` commands without CINEMATE_TAG (docker-compose.prod.yml default) use the same version.
mark_deployed() { # mark_deployed <sha-tag>
    local image
    for image in "${IMAGES[@]}"; do
        docker tag "$REGISTRY/$image:$1" "$REGISTRY/$image:deployed" || {
            echo "deploy FAILED: could not tag $image:$1 as deployed; manual \`\$DC up -d\` would start" \
                "the old version. Run: docker tag $REGISTRY/$image:$1 $REGISTRY/$image:deployed" \
                "(for every image: ${IMAGES[*]}), then check the site" >&2
            return 1
        }
    done
}

# Every image of the commit must already be in the registry (CI builds them after the merge).
require_images() { # require_images <sha-tag>
    local image
    for image in "${IMAGES[@]}"; do
        timeout 30 docker manifest inspect "$REGISTRY/$image:$1" > /dev/null 2>&1 ||
            die "образ $1 ещё не собран ($image), дождитесь CI или укажите другой тег"
    done
}

warn_pinned_tag() {
    if [ -f .env ] && grep -qE '^[[:space:]]*(export[[:space:]]+)?CINEMATE_TAG=' .env; then
        log "CINEMATE_TAG в .env закрепляет ручные команды на sha-…; уберите строку"
    fi
}

main() {
    local tag force=""
    if [ "$#" -gt 0 ]; then
        [ "$#" -le 2 ] || die "invalid command (expected <tag> or <tag> force)"
        tag="$1"
        force="${2:-}"
        [ "$#" -lt 2 ] || [ "$force" = force ] || die "invalid command (expected <tag> or <tag> force)"
    else
        local cmd="${SSH_ORIGINAL_COMMAND:-}"
        if [[ "$cmd" =~ ^([^\ ]+)(\ force)?$ ]]; then
            tag="${BASH_REMATCH[1]}"
            force="${BASH_REMATCH[2]# }"
        else
            die "invalid command (expected <tag> or <tag> force)"
        fi
    fi
    if [[ ! "$tag" =~ ^(sha-[0-9a-f]{12}|main)$ ]]; then
        die "invalid tag (expected sha-<12 hex> or main)"
    fi

    mkdir -p "$STATE_DIR"
    exec 9> "$STATE_DIR/deploy.lock"
    # Deploys queue here, so every one reaches the server and the forward-only check below
    # drops the stale ones; the newest commit always ends up live.
    if ! flock -n 9; then
        log "waiting for another deploy (up to ${LOCK_WAIT}s)"
        flock -w "$LOCK_WAIT" 9 || die "another deploy is still running after ${LOCK_WAIT}s"
    fi

    cd "$DEPLOY_DIR"
    git fetch --quiet origin main || die "git fetch failed"
    if [ "$tag" = main ]; then
        new_commit="$(git rev-parse --verify origin/main^{commit})"
    else
        new_commit="$(git rev-parse --verify --quiet "${tag#sha-}^{commit}")" ||
            die "commit ${tag#sha-} is unknown"
    fi
    git merge-base --is-ancestor "$new_commit" origin/main || die "$tag is not in origin/main"
    # `main` is a moving alias: from here on the script works only with the immutable tag.
    tag="sha-${new_commit:0:12}"

    old_commit="$(git rev-parse HEAD)"
    prev_tag=""
    prev_commit=""
    if [ -s "$STATE_DIR/current" ]; then
        read -r prev_tag prev_commit < "$STATE_DIR/current"
    fi

    # Forward only: what is live is the last verified deploy (state), else the checkout.
    local live="${prev_commit:-$old_commit}"
    if [ "$force" != force ] && git cat-file -e "$live^{commit}" 2> /dev/null &&
        git merge-base --is-ancestor "$new_commit" "$live"; then
        log "уже выложен sha-${live:0:12} (новее или тот же), пропускаю"
        return 0
    fi

    require_images "$tag" # before any change: a missing image must not touch the server

    # Only the tracked files move; .env, data/ and backups/ are untouched (no git clean).
    git reset --hard --quiet "$new_commit"
    export CINEMATE_TAG="$tag"
    warn_pinned_tag

    restore_checkout() { git reset --hard --quiet "$old_commit"; }

    log "deploying $tag ($new_commit), was ${prev_tag:-unknown}"
    # A broken compose config (e.g. a variable missing in .env) must not look like a pull failure.
    local config_out
    if ! config_out="$(dc --profile tools config -q 2>&1)"; then
        restore_checkout
        die "compose config is invalid (missing variable in .env?): $(grep -v '^WARN' <<< "$config_out" | head -n 1)"
    fi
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
    if changed deploy/Caddyfile || changed deploy/Caddyfile.stats; then
        dc up -d --force-recreate --no-deps caddy || true
    fi
    if changed deploy/crontab; then
        dc restart scheduler || true
    fi

    if wait_healthy; then
        # State first: it must say what is really running, even if the tag below fails.
        echo "$tag $new_commit" > "$STATE_DIR/current"
        echo "$tag $new_commit" >> "$STATE_DIR/history"
        mark_deployed "$tag" || return 1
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
    if changed deploy/Caddyfile || changed deploy/Caddyfile.stats; then
        dc up -d --force-recreate --no-deps caddy || true
    fi
    if changed deploy/crontab; then
        dc restart scheduler || true
    fi
    # the containers now run the previous version, healthy or not
    mark_deployed "$prev_tag" || echo "deploy: rollback could not move the deployed tag" >&2
    if wait_healthy; then
        echo "deploy: rolled back to $prev_tag, site is healthy" >&2
    else
        echo "deploy: rollback to $prev_tag is NOT healthy either, check the server" >&2
    fi
    return 1
}

main "$@"
exit $?
