#!/usr/bin/env bash
# Network jail for burrow-ci job containers (run as root by burrow-ci-firewall.service, idempotent).
# Job containers live on the Docker bridge "burrow-ci0". They may reach the public internet only:
#   FORWARD (DOCKER-USER): no private, CGNAT/Tailscale, link-local/metadata, loopback, multicast or reserved ranges.
#   INPUT: nothing on this host (Postgres, MinIO, Coolify, Control Center, MCP servers, SSH, ...).
# IPv6 is off on the network, so there is no v6 path to guard.
set -euo pipefail
IF=${BURROW_CI_BRIDGE:-burrow-ci0}
BLOCK="0.0.0.0/8 10.0.0.0/8 100.64.0.0/10 127.0.0.0/8 169.254.0.0/16 172.16.0.0/12 192.0.0.0/24 192.0.2.0/24 192.88.99.0/24 192.168.0.0/16 198.18.0.0/15 198.51.100.0/24 203.0.113.0/24 224.0.0.0/4 240.0.0.0/4"

case "${1:-apply}" in
  apply)
    # Docker creates DOCKER-USER on start and never flushes it; create it too in case Docker is not up yet.
    iptables -N DOCKER-USER 2>/dev/null || true
    # Checked before the restore starts: legacy iptables-restore holds the xtables lock while it reads its input.
    jumps=""
    iptables -C DOCKER-USER -i "$IF" -j BURROW-CI-FWD 2>/dev/null || jumps+="-I DOCKER-USER 1 -i $IF -j BURROW-CI-FWD"$'\n'
    iptables -C INPUT -i "$IF" -j BURROW-CI-IN 2>/dev/null || jumps+="-I INPUT 1 -i $IF -j BURROW-CI-IN"$'\n'
    # One commit: the old rules stay in force until the new ones replace them, and a bad rule changes nothing.
    # --noflush leaves every other chain alone; naming our two chains empties only those before the refill.
    {
      echo "*filter"
      echo ":BURROW-CI-FWD - [0:0]"
      echo ":BURROW-CI-IN - [0:0]"
      for net in $BLOCK; do echo "-A BURROW-CI-FWD -d $net -j REJECT --reject-with icmp-net-prohibited"; done
      echo "-A BURROW-CI-FWD -j RETURN"
      echo "-A BURROW-CI-IN -j REJECT --reject-with icmp-host-prohibited"
      printf '%s' "$jumps"
      echo COMMIT
    } | iptables-restore --noflush
    echo "burrow-ci firewall applied on $IF"
    ;;
  check)
    iptables -C DOCKER-USER -i "$IF" -j BURROW-CI-FWD && iptables -C INPUT -i "$IF" -j BURROW-CI-IN && echo ok
    ;;
  *) echo "usage: $0 [apply|check]" >&2; exit 2 ;;
esac
