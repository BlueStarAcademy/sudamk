# Railway 비용 절감: GnuGo 제거 · KataGo 계가 전용 기동

## 원인 요약

SUDAM 사용량의 **~96%가 Memory**입니다. CPU·트래픽이 아니라 **상시 RAM**이 비용입니다.

| 원인 | 조치 |
|------|------|
| GnuGo 별도 서비스 상시 가동 | Railway에서 **GnuGo 서비스 삭제**, `GNUGO_API_URL` 제거 |
| KataGo `b28c512` 대형 모델 상시 로드 | 기본 모델을 **`b18c384`** 로 변경 (코드/Dockerfile 반영) |
| 부팅 시 엔진+warmup으로 RAM 고정 | **Lazy start** + **3분 idle 시 엔진만 종료** |
| 계가 시 콜드 기동 대기 | 첫 패스/계가 프리컴퓨트 전 **`/api/katago/warm`** |

## 1. GnuGo 서비스 삭제 (대시보드)

1. Railway → **SUDAM** 프로젝트
2. **GnuGo** (또는 `gnugo`) 서비스 선택 → **Settings** → **Delete Service**
3. 메인 API **Variables**에서 `GNUGO_API_URL` 있으면 **삭제**

코드의 Electron/WASM GnuGo는 데스크톱용으로 남겨 두었습니다. 서버 AI 경로에서는 더 이상 쓰지 않습니다.

## 2. KataGo 서비스 환경 변수 (재배포 후 확인)

`Dockerfile.katago` 기본값:

- `KATAGO_EAGER_START=false` — 부팅 시 모델 미로드
- `KATAGO_IDLE_SHUTDOWN_MS=180000` — 3분 유휴 시 엔진 프로세스 종료
- `KATAGO_MODEL_URL` / `KATAGO_MODEL_PATH` — **b18c384** 경량 모델

이미 Variables에 옛 `b28c512` 경로가 박혀 있으면 **삭제하거나 b18로 교체**하세요. Variables가 Dockerfile ENV보다 우선합니다.

## 3. 사용자 대기 최소화

- 상호 패스 전(첫 패스) 프리컴퓨트가 **`/api/katago/warm`** 후 분석을 시작합니다.
- 컨테이너(Express)는 항상 켜 두어 Railway Serverless 콜드스타트(~수십 초)를 피합니다.
- 내려가는 것은 **KataGo 엔진 프로세스(모델 RAM)** 뿐입니다. 재기동은 디스크의 모델을 다시 올리는 수준입니다(경량 모델 기준 보통 수 초).

## 4. 예상 효과

- GnuGo 서비스 제거: 해당 서비스 RAM 비용 전액 절감
- b28 → b18 + idle unload: KataGo 상시 수 GB → **유휴 시 Node 수십~백 MB** 수준
- 청구에서 Memory 항목이 크게 줄어야 정상입니다.
