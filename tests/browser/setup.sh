#!/usr/bin/env bash
# Downloads what the browser acceptance tests need into .browser-test/ (gitignored):
# a private Firefox, geckodriver and the signed Tampermonkey add-on, and makes a
# throwaway TLS certificate. Nothing touches the system or your own Firefox profile.
set -euo pipefail

# 10 - Paths
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
DIR="${BROWSER_TEST_DIR:-$ROOT/.browser-test}"
mkdir -p "$DIR" && cd "$DIR"

# 20 - Firefox
if [ ! -x firefox/firefox ]; then
    curl -fsSL -o firefox.tar.xz "https://download.mozilla.org/?product=firefox-latest-ssl&os=linux64&lang=en-US"
    tar xf firefox.tar.xz && rm firefox.tar.xz
fi

# 30 - geckodriver
if [ ! -x geckodriver ]; then
    tag="$(curl -fsSL -o /dev/null -w '%{url_effective}' https://github.com/mozilla/geckodriver/releases/latest | sed 's|.*/||')"
    curl -fsSL "https://github.com/mozilla/geckodriver/releases/download/$tag/geckodriver-$tag-linux64.tar.gz" | tar xz
fi

# 40 - Tampermonkey, signed build from addons.mozilla.org
if [ ! -f tampermonkey.xpi ]; then
    curl -fsSL -o tampermonkey.xpi "https://addons.mozilla.org/firefox/downloads/latest/tampermonkey/latest.xpi"
fi

# 50 - Self-signed certificate for the mock chatgpt.com
if [ ! -f cert.pem ]; then
    openssl req -x509 -newkey rsa:2048 -nodes -days 3650 -keyout key.pem -out cert.pem \
        -subj "/CN=chatgpt.com" -addext "subjectAltName=DNS:chatgpt.com" 2>/dev/null
fi

firefox/firefox --version
./geckodriver --version | head -1
