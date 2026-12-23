#!/usr/bin/env bash
# GitHub Pages(브랜치 배포, /docs 폴더)용 웹 빌드를 저장소 루트 docs/ 에 새로 만든다.
# 사용: quarantine 폴더에서  bash scripts/pages.sh  → 커밋 · 푸시하면 Pages 가 다시 배포
set -euo pipefail
cd "$(dirname "$0")/.."
npm run build
rm -rf ../docs
cp -r dist ../docs
touch ../docs/.nojekyll
echo "docs/ 갱신: $(du -sh ../docs | cut -f1)"
