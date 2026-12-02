#!/usr/bin/env bash
# Isolated Linux build; a container run is not native desktop acceptance.
set -euo pipefail
export DEBIAN_FRONTEND=noninteractive
if [[ "${MANGO_PREPARED_BUILDER:-0}" != 1 ]]; then
  apt-get update
  apt-get install -y --no-install-recommends ca-certificates curl git unzip xz-utils build-essential g++ pkg-config libx11-dev libxkbfile-dev libsecret-1-dev libkrb5-dev python3 python-is-python3 python3-setuptools fakeroot rpm libasound2t64 libatk-bridge2.0-0 libgtk-3-0 libnss3 libgbm1 xvfb xauth dbus-x11
else
  command -v gcc g++ pkg-config git unzip fakeroot python3
  pkg-config --modversion x11 xkbfile libsecret-1
fi
if ! id mango-builder >/dev/null 2>&1; then useradd --create-home --uid 1001 mango-builder; fi
mkdir -p /work/mango-build
chown mango-builder:mango-builder /work/mango-build
tar -xJf /inputs/node.tar.xz -C /opt
export PATH=/opt/node-v24.22.1-linux-x64/bin:$PATH
# The upstream desktop bundle starts several esbuild jobs; leave room for both
# the JS heap and Go service within the 10 GiB container instead of hitting OOM.
exec runuser -u mango-builder -- env PATH="$PATH" NODE_OPTIONS=--max-old-space-size=4096 GOMEMLIMIT=2048MiB GOGC=50 GOMAXPROCS=2 PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 bash /inputs/build-user.sh
