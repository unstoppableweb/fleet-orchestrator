#!/usr/bin/env bash
# load5.sh: print the 5-minute load average. Works on Linux (/proc/loadavg) and macOS (sysctl).
set -euo pipefail
if [ -r /proc/loadavg ]; then
  awk '{print $2}' /proc/loadavg
else
  sysctl -n vm.loadavg | awk '{print $3}'   # macOS prints "{ 1m 5m 15m }"
fi
