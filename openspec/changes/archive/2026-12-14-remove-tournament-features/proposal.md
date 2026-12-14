# 대회 기능 제거 및 내전 전적 관리로 범위 축소

## Why

대회 등록을 꺼도 대회·팀 화면과 저장 구조가 남고 내전 등록과 정리까지 대회 저장소에 의존한다. 빈 DB에 설치했을 때 내전 전적 관리만으로 동작하도록 범위를 줄인다.

## What Changes

- **BREAKING** 대회 생성·조회·보관, 팀·명단 이력·팀장·코멘트, 공식 경기 검토·확정, 스크림, 관련 페이지·액션·API를 제거한다.
- 대회 전용 테이블과 분류 간 중복 등록부를 없앤다. 웹과 데스크톱은 내전 경기의 파일 해시와 원본 URL을 기준으로 중복과 정리 대상을 판별한다.
- 내전의 양 팀·포지션·참가자, 경기 관리와 통계, 모임원·계정, 권한, 감사, 예약 한도와 원본 보호를 유지한다.
- 새 DB 설치만 지원한다. 기존 DB·Blob 삭제, 데이터 이관, 실제 배포는 범위 밖이다.

## Capabilities

### New Capabilities

- 없음.

### Modified Capabilities

- `tournament-management` — 대회 관리 요구사항 5개 폐지.
- `tournament-team-rosters` — 팀·명단 요구사항 5개 폐지.
- `match-storage` — 내전 전용 저장과 과거 대회 진입점 차단을 명시.

## Impact

Next.js 라우트와 공유 업로드 컴포넌트, Drizzle 스키마·마이그레이션, 저장·정리·관리 쿼리, 브라우저 테스트와 배포 안내가 바뀐다. [설계](design.md)와 [작업 목록](tasks.md)을 따른다. 기존 [대회 리플레이 추가 계획](../../../withdrawn/add-tournament-replay-management/proposal.md)의 미완료 검증은 이 제안으로 완료되지 않는다.
