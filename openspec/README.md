# 요구사항과 변경 기록

- [specs](specs): 현재 구현을 기준으로 정리한 기능·권한·데이터 계약.
- [changes](changes): 아직 완료되지 않은 변경. `tasks.md`의 미완료 항목을 확인한다.
- [changes/archive](changes/archive): 완료된 변경의 당시 제안·설계·검증 이력. 과거 인증 방식, 제공자와 배포 리전은 현재 설정 지침이 아니다.

[웹 다중 리플레이 업로드 계획](changes/add-web-multi-replay-upload/proposal.md)은 여러 파일 선택과 순차 업로드, 파일별 결과·재시도 및 예약 횟수 제한 기본 해제(활성화 시 24시간 계정 60회·전체 200회)을 다룬다. 웹·desktop 공유 방식은 유지한다. 로컬 구현과 자동 검사를 진행했으며 실제 Blob 전송·저장 수용 검증은 남아 있다. [설계](changes/add-web-multi-replay-upload/design.md)와 [작업 목록](changes/add-web-multi-replay-upload/tasks.md)을 참고한다.

현재 저장하는 경기는 내전뿐이다. [이전 추가 계획](withdrawn/add-tournament-replay-management/proposal.md)은 미완료 확인 항목과 함께 철회 이력으로 보존했다. 철회 이력은 정식 명세와 완료 아카이브에 포함하지 않는다.

현재 활성 변경에는 모임원 화면의 실제 브라우저 검증과 업로드 정리·공유 예산의 운영 검증이 남아 있다. 로컬 테스트 완료를 운영 확인으로 간주하지 않는다. 삭제된 날짜별 검증 보고서는 Git 이력에서 확인할 수 있다.

배포·개발 방법은 [사용 문서](../docs/README.md)를 참고한다. 명세 정합성은 `openspec validate --all --strict`로 확인한다.
