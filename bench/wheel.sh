#!/usr/bin/env bash
# Plays wheel patterns through a virtual hi-res mouse (uinput) into the desktop app and
# records what WebKitGTK delivers and where the reader goes: the real input path, which
# the browser tests cannot reach.
#
#   bench/wheel.sh [pattern,pattern…] [python]     patterns: single double spin hires back slow half (all)
#
# Linux with the Hyprland compositor only (it finds and focuses the window with hyprctl).
# Needs the dev server (npm --prefix app run dev), the desktop app's debug build
# (cargo build -p volumen), write access to /dev/uinput, and a Python with evdev
# (python-evdev; the second argument names that Python).
set -euo pipefail
cd "$(dirname "$0")/.."
PY="${2:-python3}"
need() { echo "wheel.sh: $*" >&2; exit 1; }
[[ "$(uname -s)" == Linux ]] || need "Linux: the mouse is a uinput device"
command -v hyprctl >/dev/null || need "the Hyprland compositor: the window is found and focused with hyprctl"
VOLUMEN="${CARGO_TARGET_DIR:-target}/debug/volumen"
[[ -x $VOLUMEN ]] || need "the desktop app's debug build: cargo build -p volumen"
[[ -w /dev/uinput ]] || need "write access to /dev/uinput (the input group, or a udev rule)"
"$PY" -c 'import evdev' 2>/dev/null || need "a Python with evdev: pip install evdev, or name that Python as the second argument"
curl -sf -o /dev/null http://localhost:5193/ || need "nothing answers at http://localhost:5193/: start the dev server: npm --prefix app run dev"
OUT=$(mktemp)
TYPESET_SELFTEST=wheel timeout 90 "$VOLUMEN" >"$OUT" 2>/dev/null &
APP=$!
for _ in $(seq 1 80); do grep -q "SELFTEST ready" "$OUT" && break; sleep 0.25; done
grep -q "SELFTEST ready" "$OUT" || { echo "the app never became ready"; kill $APP; exit 1; }
# the app's own window, found by its process id (the child of `timeout`)
WIN=$(pgrep -P $APP volumen | head -1)
read -r X Y < <(hyprctl clients -j | python3 -c "
import sys, json
pid = $WIN
for c in json.load(sys.stdin):
    if c['pid'] == pid: print(c['at'][0] + c['size'][0] // 2, c['at'][1] + c['size'][1] // 2)")
hyprctl dispatch "hl.dsp.window.focus({ window = \"pid:$WIN\" })" >/dev/null || true
hyprctl dispatch "hl.dsp.cursor.move({ x = $X, y = $Y })" >/dev/null
"$PY" -I bench/wheel_inject.py "${1:-all}"
for _ in $(seq 1 60); do grep -q '"events"' "$OUT" && break; sleep 0.5; done
grep '"events"' "$OUT" | sed 's/^SELFTEST //'
wait $APP || true
rm -f "$OUT"
