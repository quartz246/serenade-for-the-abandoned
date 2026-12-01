#!/bin/sh
# Restart the live game only when no one is mid-game (games also survive restarts, but don't test that on players).
s=$(curl -s http://127.0.0.1:8190/status); echo "status: $s"
case "$s" in *'"connected":0'*|'') systemctl --user restart daemon-solo && echo restarted ;; *) echo "players connected: not restarting (use --force)"; [ "$1" = "--force" ] && systemctl --user restart daemon-solo && echo forced ;; esac
