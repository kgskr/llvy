# 요구사항과 변경 기록

- [specs](specs): 현재 구현을 기준으로 정리한 기능·권한·데이터 계약.
- [changes](changes): 아직 완료되지 않은 변경. `tasks.md`의 미완료 항목을 확인한다.
- [changes/archive](changes/archive): 완료된 변경의 당시 제안·설계·검증 이력. 과거 인증 방식, 제공자와 배포 리전은 현재 설정 지침이 아니다.

[웹 다중 리플레이 업로드 계획](changes/add-web-multi-replay-upload/proposal.md)은 여러 파일 선택과 순차 업로드, 파일별 결과·재시도 및 계정별 예약 한도 24시간 10회 → 30회 상향을 다룬다. 전체 50회 한도와 웹·desktop 공유 방식은 유지한다. 로컬 구현과 자동 검사를 진행했으며 실제 Blob 전송·저장 수용 검증은 남아 있다. [설계](changes/add-web-multi-replay-upload/design.md)와 [작업 목록](changes/add-web-multi-replay-upload/tasks.md)을 참고한다.

대회 기능은 [완료된 대회·팀 관리](changes/archive/2026-11-01-add-tournament-management/proposal.md)과 이를 선행 조건으로 하는 [대회·스크림 리플레이 계획](changes/add-tournament-replay-management/proposal.md)으로 나눈다. 종료일 선택 입력, 관리자·오너의 5인 팀 일괄 등록과 구성원 교체, 대회 내 여러 팀 중복 참가 허용, 팀원 코멘트 100자, 별도 팀 등록 없는 스크림 대항팀을 다룬다. 공식 경기·스크림은 내전과 분리해 저장하고 전역 파일 중복·Blob 원본 보존을 함께 설계한다. 대회·명단과 별도 리플레이 저장/관리 코드를 구현했고 migration은 격리 DB에서 검사했다. [팀 관리 작업](changes/archive/2026-11-01-add-tournament-management/tasks.md)과 [경기 관리 작업](changes/add-tournament-replay-management/tasks.md)에 실제 완료 범위를 표시한다. 대회·팀 관리는 정식 명세에 동기화하고 아카이브했다. 실제 Blob 수용 검증과 운영 전환은 남아 있으며 대회 리플레이 신규 등록은 기본 비활성이다. [검증 기록](../docs/validation/2026-11-01-tournaments.md)을 따른다.

현재 활성 변경에는 모임원 화면의 실제 브라우저 검증과 업로드 정리·공유 예산의 운영 검증이 남아 있다. 로컬 테스트 완료를 운영 확인으로 간주하지 않는다. 삭제된 날짜별 검증 보고서는 Git 이력에서 확인할 수 있다.

배포·개발 방법은 [사용 문서](../docs/README.md)를 참고한다. 명세 정합성은 `openspec validate --all --strict`로 확인한다.
