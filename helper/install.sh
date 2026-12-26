#!/usr/bin/env bash
# Installs the folder helper of ChatGPT Exporter - AB Fork for the current user.
#
#   helper/install.sh             install or update, and start it at every login
#   helper/install.sh uninstall   remove it. The exports stay.
set -euo pipefail

# 10 - Locations
SOURCE="$(cd "$(dirname "$0")" && pwd)/chatgpt_export_helper.py"
NAME="chatgpt-export-ab"
PROGRAM="${XDG_DATA_HOME:-$HOME/.local/share}/$NAME/chatgpt_export_helper.py"
UNIT="${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user/$NAME.service"
PYTHON=/usr/bin/python3

# 20 - Uninstall
if [ "${1:-}" = "uninstall" ]; then
    systemctl --user disable --now "$NAME.service" 2>/dev/null || true
    rm -f "$UNIT" "$PROGRAM"
    rmdir "$(dirname "$PROGRAM")" 2>/dev/null || true
    systemctl --user daemon-reload
    echo "Removed. Your exports are still in ~/.chatgpt-export-ab"
    exit 0
fi

# 30 - Check
"$PYTHON" -c 'import sys; sys.exit(sys.version_info < (3, 9))' || { echo "Python 3.9 or later is needed at $PYTHON" >&2; exit 1; }

# 40 - Install
install -D -m 644 "$SOURCE" "$PROGRAM"
mkdir -p "$(dirname "$UNIT")"
cat > "$UNIT" <<EOF
[Unit]
Description=ChatGPT Exporter - AB Fork: saves exports in ~/.chatgpt-export-ab

[Service]
ExecStart=$PYTHON "$PROGRAM"
Restart=on-failure
RestartSec=5
NoNewPrivileges=true

[Install]
WantedBy=default.target
EOF

# 50 - Start
systemctl --user daemon-reload
systemctl --user enable --quiet "$NAME.service"
systemctl --user restart "$NAME.service"

# 60 - Verify
"$PYTHON" - <<'EOF'
import json, sys, time, urllib.request
request = urllib.request.Request("http://127.0.0.1:47615/v1/status", headers={"X-ChatGPT-Export": "1"})
for _ in range(20):
    try:
        answer = json.load(urllib.request.build_opener(urllib.request.ProxyHandler({})).open(request, timeout=2))
        print(f"Running. Version {answer['version']}, saving to {answer['folder']}")
        sys.exit(0)
    except OSError:
        time.sleep(0.25)
print("The helper does not answer. See: journalctl --user -u chatgpt-export-ab", file=sys.stderr)
sys.exit(1)
EOF
