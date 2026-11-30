#!/bin/sh
# KBO escape 개발 하네스: 한 번에 전부 확인한다. 실패하면 0이 아닌 코드로 끝난다.
# 사용: sh scripts/check.sh [방 개수=50]
set -e
cd "$(dirname "$0")/.."
N="${1:-50}"
echo "== 1/3 단위·카탈로그·망가진 방 테스트"
node --test tests/*.test.cjs
echo "== 2/3 방 ${N}개 생성+검증 (시드 1000~)"
node prototype/generator.cjs generate --team doosan --count "$N" --seed 1000 --out build/rooms
echo "== 3/3 작업 트리 상태"
git status -sb | head -5
echo "OK"
