#!/bin/bash
# Railway 환경에서 KataGo 모델 파일을 다운로드하는 스크립트
# 기본: 계가용 경량 b18c384 (b28c512 대비 RAM·기동 시간 절감)

set -e

KATAGO_DIR="/app/katago"
MODEL_FILE="${KATAGO_MODEL_PATH:-$KATAGO_DIR/kata1-b18c384nbt-s9996604416-d4316597426.bin.gz}"
MODEL_URL="${KATAGO_MODEL_URL:-https://media.katagotraining.org/uploaded/networks/models/kata1/kata1-b18c384nbt-s9996604416-d4316597426.bin.gz}"

# KataGo 디렉토리 생성
mkdir -p "$KATAGO_DIR"

# 이미 모델 파일이 있으면 스킵
if [ -f "$MODEL_FILE" ]; then
    echo "[KataGo] Model file already exists at $MODEL_FILE, skipping download"
    exit 0
fi

echo "[KataGo] Downloading KataGo model file from $MODEL_URL..."
echo "[KataGo] (lightweight b18c384 for scoring; override with KATAGO_MODEL_URL if needed)"

# 모델 파일 다운로드
curl -L -A "KataGo-NodeService/1.0" -o "$MODEL_FILE" "$MODEL_URL" || {
    echo "[KataGo] Failed to download model file"
    exit 1
}

# 파일 크기 확인
if [ ! -f "$MODEL_FILE" ] || [ ! -s "$MODEL_FILE" ]; then
    echo "[KataGo] Downloaded model file is empty or missing"
    exit 1
fi

echo "[KataGo] Successfully downloaded model file to $MODEL_FILE"
echo "[KataGo] Model file size: $(du -h "$MODEL_FILE" | cut -f1)"
