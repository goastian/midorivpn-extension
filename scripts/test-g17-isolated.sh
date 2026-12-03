#!/usr/bin/env bash
set -euo pipefail

extension_root="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
case "${1:-all}" in
  chrome|firefox) browsers=("$1") ;;
  all) browsers=(chrome firefox) ;;
  *) echo "Usage: bash scripts/test-g17-isolated.sh [chrome|firefox|all]" >&2; exit 2 ;;
esac

for binary in bwrap ip node openssl; do command -v "$binary" >/dev/null; done
fixture_root="$(mktemp -d /tmp/midori-g17-sandbox-XXXXXX)"
mkdir -p "$fixture_root/source" "$fixture_root/results"
for directory in src config manifest public scripts compressed-assets; do
  cp -a "$extension_root/$directory" "$fixture_root/source/"
done
for filename in package.json package-lock.json webpack.config.js tsconfig.json vitest.config.mjs eslint.config.mjs .babelrc; do
  cp "$extension_root/$filename" "$fixture_root/source/"
done
cat > "$fixture_root/runner.sh" <<'RUNNER'
set -euo pipefail
ulimit -t 240
ulimit -u 4096
ulimit -f 131072
ulimit -n 2048
mkdir -p /work/home /work/cache /work/tmp
ip link add ice-fixture type dummy
ip addr add 192.0.2.2/24 dev ice-fixture
ip link set ice-fixture up
ip route add default dev ice-fixture
cp -r /source /work/extension
cp -a /deps /work/extension/node_modules
cd /work/extension
node scripts/test-g17.mjs "$G17_BROWSER"
RUNNER

for browser in "${browsers[@]}"; do
  echo "G17 $browser: $fixture_root/results"
  browser_options=()
  if [[ "$browser" == firefox && -n "${G17_FIREFOX_DIR:-}" ]]; then
    test -x "$G17_FIREFOX_DIR/firefox"
    browser_options=(--ro-bind "$G17_FIREFOX_DIR" /test-browser --setenv PROXY_TEST_BROWSER_BINARY /test-browser/firefox)
  fi
  bwrap --unshare-all --uid 0 --gid 0 --cap-add CAP_NET_ADMIN --die-with-parent --new-session \
    --ro-bind /usr /usr --symlink usr/bin /bin --symlink usr/lib /lib --symlink usr/lib64 /lib64 \
    --ro-bind /etc /etc --proc /proc --dev /dev \
    --size 2147483648 --tmpfs /work --size 536870912 --tmpfs /tmp \
    --ro-bind "$fixture_root/source" /source --ro-bind "$extension_root/node_modules" /deps \
    --bind "$fixture_root/results" /artifacts --ro-bind "$fixture_root/runner.sh" /runner.sh \
    --clearenv --setenv PATH /usr/bin:/bin --setenv HOME /work/home --setenv TMPDIR /work/tmp \
    --setenv XDG_CACHE_HOME /work/cache --setenv XDG_CONFIG_HOME /work/home --setenv LANG C.UTF-8 \
    --setenv MOZ_DISABLE_CONTENT_SANDBOX 1 --setenv G17_BROWSER "$browser" \
    --setenv G17_ISOLATED_NETWORK 1 --setenv G17_OUTPUT_DIR /artifacts --setenv G17_PANEL_ONLY "${G17_PANEL_ONLY:-0}" \
    "${browser_options[@]}" /usr/bin/timeout 300 bash /runner.sh
done
