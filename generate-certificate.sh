HOST_IP=$(ipconfig getifaddr en0 2>/dev/null || hostname -I | awk '{print $1}')

docker run --rm \
  -v "$(pwd):/app" \
  -w /app \
  node:22 \
  sh -c "
    apt-get update &&
    apt-get install -y curl libnss3-tools &&
    ARCH=\$(uname -m) &&
    if [ \"\$ARCH\" = \"aarch64\" ]; then
      MKCERT_URL=https://dl.filippo.io/mkcert/latest?for=linux/arm64
    else
      MKCERT_URL=https://dl.filippo.io/mkcert/latest?for=linux/amd64
    fi &&
    curl -JL \$MKCERT_URL -o /usr/local/bin/mkcert &&
    chmod +x /usr/local/bin/mkcert &&
    mkcert -install &&
    mkdir -p certs &&
    mkcert \
      -cert-file certs/cert.pem \
      -key-file certs/key.pem \
      localhost \
      127.0.0.1 \
      ::1 \
      $HOST_IP
  "