#!/usr/bin/env bash
# Proves backup-minidev.sh, backup-dev-t3os.sh, its timer and the documented restore in one throwaway container:
# a fake MiniDev with systemd and its own Docker, and sshd on :22 standing in for Dev.
# Needs Docker with --privileged. KEEP=1 leaves the container up for debugging.
set -euo pipefail
HERE=$(cd "$(dirname "$0")" && pwd); NAME=burrow-backup-test-$$
cleanup() { [ -n "${KEEP:-}" ] || { docker rm -fv "$NAME" >/dev/null 2>&1; docker rmi -f "$NAME" >/dev/null 2>&1; } || true; }
trap cleanup EXIT

docker build -q -t "$NAME" - >/dev/null <<'DOCKERFILE'
FROM ubuntu:24.04
RUN apt-get update -qq && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq --no-install-recommends \
  systemd systemd-sysv dbus dbus-user-session docker.io docker-compose-v2 iptables restic openssh-server openssh-client \
  netcat-openbsd python3 jq sudo rsync curl ca-certificates >/dev/null
RUN userdel -r ubuntu && useradd -m -u 1000 -s /bin/bash -G docker user && echo 'user ALL=(ALL) NOPASSWD:ALL' > /etc/sudoers.d/user
CMD ["/sbin/init"]
DOCKERFILE
docker run -d --name "$NAME" --hostname minidev --privileged --cgroupns=private --tmpfs /run --tmpfs /run/lock \
  -v /var/lib/docker -v /var/lib/containerd "$NAME" >/dev/null
docker cp "$HERE/.." "$NAME:/opt/scripts"
docker exec "$NAME" chmod -R a+rX /opt/scripts
for _ in $(seq 60); do docker exec "$NAME" docker info >/dev/null 2>&1 && break; sleep 2; done
docker exec "$NAME" loginctl enable-linger user
sleep 3
docker exec -u user -e HOME=/home/user -e USER=user -e XDG_RUNTIME_DIR=/run/user/1000 -w /home/user \
  "$NAME" bash /opt/scripts/test/backup-inner.sh
