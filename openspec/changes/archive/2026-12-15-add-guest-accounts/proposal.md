# Proposal

## Why

일회성 참가자를 모임원으로 만들지 않고 분류하여 미연결 대기 목록을 정리하고 이후에도 등록한 계정을 찾을 수 있어야 한다.

## What Changes

- 모임원 연결에 게스트 선택을 제공하고 경기 화면에 롤 닉네임을 유지한다.
- 미연결 계정 아래에서 게스트를 10개씩 조회하고 해제·모임원 연결을 지원한다.

## Capabilities

### New Capabilities

없음.

### Modified Capabilities

- `member-registry`에 게스트 분류, 표시와 독립 페이지를 추가한다.

## Impact

Riot 계정 스키마와 감사, 관리자 화면, 경기 상세와 캐시, 배포 안내가 변경된다.
