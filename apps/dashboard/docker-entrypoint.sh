#!/bin/sh
set -eu

api_base="${VITE_API_BASE_URL:-http://localhost:3000}"
cat > /usr/share/nginx/html/runtime-config.js <<EOF
window.__SIGNALBRIDGE_CONFIG__ = {
  apiBaseUrl: "${api_base}"
};
EOF
