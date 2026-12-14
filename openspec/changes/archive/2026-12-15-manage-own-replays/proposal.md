# Proposal

## Why

잘못 올린 경기를 업로더가 직접 전적에서 제외할 수 있어야 한다.

## What Changes

- 웹 상세에서 최초 등록 계정에 한해 현재 업로더에게 제외를 허용한다.
- 같은 권한으로 확인 후 경기·참가자와 원본 Blob을 영구 삭제한다.
- 복구와 날짜·댓글 편집은 관리자·오너에게 유지한다.

## Capabilities

### New Capabilities

없음.

### Modified Capabilities

- `match-management`에서 업로더의 본인 경기 제외를 허용한다.

## Impact

경기 상세, 서버 액션, 감사 기반 권한 검사와 관련 안내를 변경한다. 데스크톱 API는 유지한다.
