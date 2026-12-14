# 대회·명단·리플레이 검증

확인일: 2026-11-01. 적용 범위: 로컬 소스, 저장된 migration, 격리 PostgreSQL 17 및 실제 브라우저. 운영 배포·운영 DB·실제 Blob 전송은 검증하지 않았다.

## 구현 범위

- 종료일 선택 대회, 독립 상태, 완성된 5포지션 팀·팀장, 명단 버전·동시 수정 거부, 관리용 100자 코멘트, 보관/복원.
- 별도 공식 경기/스크림 저장, 검토·확정 귀속 스냅샷·재검토·정정·제외/복원, 기간 검증, 역할별 목록/상세와 계정 대기열.
- 전역 파일 해시 등록부·기존 내전 backfill, 예약에 고정된 경기 맥락, 공유 예산·업로드 큐, 양쪽 Blob 원본 보존, desktop의 terminal 분류 충돌.
- 대회 영역과 전후 변경 값을 보존하는 감사 및 올바른 경기 링크. 기존 원본 고정 계약은 변경하지 않았다.

## 자동 검사

`REPLAY_TOURNAMENT_POSTGRES_TEST_URL`을 지정한 최종 `npm run check` 통과: 1,080 tests passed, 93 skipped; lint·typecheck·production build·desktop 빌드 액션·format 통과. OpenSpec strict는 아카이브 전 31개, 임시 사본의 두 변경 순차 동기화 후 34개가 통과했다. 실제 대회·팀 아카이브 후 strict 32개가 통과했고 활성 목록에서 해당 변경이 제거됐다. 기본 전체 테스트의 미설정 Redis·별도 PostgreSQL·실제 리플레이 검사는 skip되며 그 결과를 실환경 성공으로 계산하지 않는다.

대회 관련 재현 명령은 [개발 안내](../../openspec/withdrawn/add-tournament-replay-management/tasks.md)를 따른다.

- PGlite 실제 migration/파서/저장 검사: Unicode 경계·5인 제약·이력·삭제 스냅샷·역할별 코멘트·감사 rollback, 공식 검토/확정·출전 귀속 보존, 다른 업로더의 비공개 중복·예약 삭제 후 접근 제어, 스크림·계정 연결, 기간 축소 후 복원 거부, 전역 충돌, 내전 통계 분리.
- 모의 Blob HTTP 검사: 예약 맥락을 처리 body로 교체하지 못함, 다른 처리 endpoint 거부, COMMIT 후 응답 유실 때 원본 보존과 상태 조회 복구, 검토 중/확정/제외 원본의 만료 정리 보존. Blob `fetch`/`list`/`del`은 모의다.
- migration 전환 검사: `0012` 이전 게임과 pending을 만든 뒤 migration을 적용해 ID·URL·NULL 내전 맥락 유지와 registry 누락 0을 확인했다. pause 중 처리/cleaning/new game 거부, 해제 후 기존 예약 재개와 비활성 rollback의 원본 소유권 유지도 확인했다. 구/새 배포 URL·cron의 실제 배수 연습은 포함하지 않는다.
- 실제 PostgreSQL 17: 8개 검사에서 명단·팀장 교체 revision 경쟁, 삭제 스냅샷, 권한 회수 경쟁, 기간 수정/복원 경쟁, 계정 재연결/확정 경쟁, 내전/대회 동시 hash 등록의 단일 소유·10인 원자적 저장을 확인했다. 종료일 경계·늦은 제출·업로드 대기 중 기간 재검증과 실제 writer가 커밋한 후 정책 pause가 완료되는 배수·기존 예약 재개도 확인했다.
- desktop 서버 fixture: 대회 소유 파일 처리 결과가 `failed/replay_context_conflict`이며 게임 ID/링크가 없고 상태 복구에도 유지되는지 검사했다. 기존 내전 성공/중복·예약/전송/복구 회귀도 실행했다.
- 지원 Go 클라이언트의 수정하지 않은 로컬 소스 임시 사본에서 같은 JSON을 `Result`로 decode → `validResult` → `resultError`로 처리하는 호환 fixture가 통과했다. `go test ./internal/desktop -run TestTournamentConflictCompatible -count=1`로 검사했으며 실제 Windows exe 실행은 아니다. 서비스 기본 빌드는 형제 저장소를 요구하지 않는다.

## 실제 브라우저

임시 localhost Next.js 앱과 PostgreSQL을 사용했다. DB 드라이버만 로컬 `pg`로 연결하고 운영 설정은 복사하지 않았다. 가상 로그인 계정을 미리 준비해 정상 서명된 세션과 DB 권한 검사를 사용했다. Discord OAuth 로그인은 검사하지 않았다.

- 오너의 종료일 미정 대회 생성, 진행 중 5인 등록·포지션 변경·팀원 교체·팀장 재지정·코멘트 해제와 새 버전 저장.
- 이전 버전의 구성원·팀장·코멘트 보존과 다른 팀의 같은 모임원 참가 허용.
- 명단 중복 인원 오류와 입력 보존, 관리자 두 탭의 stale revision 저장 거부, 생성 후 저장한 팀 상세 이동.
- 종료일 없는 종료 상태, 대회·팀 보관/복원과 이력 유지.
- viewer/uploader의 명단 조회에 코멘트·관리 폼 없음, admin/owner의 관리 입력, 390×844 모바일 명단과 기본 데스크톱 화면, 키보드 Space/Enter 저장.
- 합성 리플레이를 서비스 계층으로 저장한 뒤 공식 검토→브라우저 확정→공식 집계, 스크림 즉시 확정/분리 집계와 대항팀 선택→고정 맥락 업로드 큐 진입을 확인했다. 실제 파일의 Blob 전송은 수행하지 않았다.

## 남은 수용과 배포

실제 Blob 검증은 보류다. 공식 업로드부터 확정까지와 미연결 스크림의 실제 Blob 경로, 실제 중복/분류 충돌·실패 후 원본 보존은 별도로 확인해야 한다. 운영 migration·구/새 writer/cron 배수·등록 활성화도 미수행이다. `tournament_enabled=false` 기본값을 유지하고 [전환 절차](2026-11-07-tournament-migration.md)를 따른다.

위키 업로더·연동 요약과 출처·변경 기록에는 desktop의 대회 hash 충돌과 미완료 외부 검증 범위만 반영했다.

## OpenSpec 완료 상태

`add-tournament-management`의 26개 작업을 완료하고 [2026-11-01 아카이브](../../openspec/changes/archive/2026-11-01-add-tournament-management/tasks.md)에 보존했다. 정식 `tournament-management`·`tournament-team-rosters` 명세를 동기화했다. `add-tournament-replay-management`는 41/44개 완료 상태로 유지한다. 남은 항목은 배포 전체 전환 연습과 실제 Blob 수용/원본 보존 검증이다.

## 2026-11-02 재로그인 복귀 경로 검증

대회 업로드 중 로그인 만료 시 같은 대회의 `/tournaments/{id}/upload`로 복귀하도록 수정했다. 기존 내전의 `/upload` 복귀와 선택 목록·결과의 비영속 정책은 유지한다. 실제 업로드 폼을 공식·스크림의 로그인 만료 상태로 렌더링하는 회귀 검사 두 개가 수정 전 `/upload` 반환으로 실패했고, 수정 후 기존 내전 검사를 포함한 폼 검사 10개가 통과했다.

`npm run check` 통과: 1,074 tests passed, 101 skipped; lint·typecheck·production build·desktop 빌드 액션·format 통과. 별도 PostgreSQL·Redis·실제 리플레이 환경은 이번 검사에 지정하지 않았다. `openspec validate --all --strict` 32개 통과. 실제 Discord OAuth·브라우저 로그인·Blob 전송 검증은 추가 수행하지 않았다. 재로그인 작업 3.7을 완료해 활성 변경은 42/45개 완료 상태이며, 남은 세 수용 항목 때문에 아카이브하지 않았다.

## 2026-11-02 정책·스냅샷·관리 폼 회귀 검증

정책 거절을 입력 오류와 구분하는 503, Blob 보존과 롤백이 확인된 처리의 선점 해제, 만료 정리의 paused 반환을 구현했다. 웹 예약·공유 예산·감사를 같은 트랜잭션으로 묶었으며 예약·실패·만료 감사에 대회 영역과 식별자를 보존한다. COMMIT 결과 불명확이나 선점 해제 실패는 재시도 가능한 정책 거절로 오인하지 않는다.

`0013_tournament_ingestion_identity.sql`은 최초 저장 신원을 공식 확정 귀속과 분리한다. 최초 신원을 알 수 있는 변경 전 스크림만 보완하고 기존 확정 이력은 유지한다. 재검토·정정은 확정 귀속만 해제하며 원본 통계와 최초 신원은 유지한다.

Node.js 24.22.1, `VITEST_MAX_WORKERS=2`, 폐기 가능한 PostgreSQL 17의 `REPLAY_TOURNAMENT_POSTGRES_TEST_URL`을 지정한 최종 `npm run check` 통과: **1,100 tests passed, 93 skipped**. 이 수치에는 실제 PostgreSQL 경쟁 검사 8개가 포함된다. lint·typecheck·production build·desktop 빌드 액션·format도 통과했다. 별도 인증 PostgreSQL·Redis·실제 리플레이 설정이 필요한 검사는 skip 상태다. `openspec validate --all --strict` 32개와 tracked/staged/untracked 공백 검사가 통과했다.

- PGlite 및 모의 Blob 검사: 맥락 오류·정책 비활성·감사 실패의 예약/예산 rollback, 선점 전후 pause·대회 비활성의 503/원본 보존, 동일 바인딩 재개, actor/nonce/URL 불일치의 선점 해제 거부, 실패·만료 예약 삭제 후 감사 맥락 유지.
- 실제 PostgreSQL: 전체 migration 체인 적용, 기존 잠금·소유권·확정 경쟁 회귀와 정책 차단 예약의 예산 불변 확인. 배포 간 writer·cron 전환을 재현한 검사는 아니다.
- 추가 경계 검사: 외부 연결 오류 안에 SQL 55000이 중첩되어도 unknown COMMIT 보호 유지, 선점 해제 실패 시 Blob·claim 보존, 큐 중단 후 명시적 새 예약 재시도와 미시작 파일 재개.
- 스냅샷 검사: 최초 연결/미연결 신원, 확정→재검토→재확정→스크림 정정, 확정 귀속 해제·원본 통계 보존·최초 신원 변경 거부, 알 수 없는 과거 신원의 미상 유지.

별도 Chromium 컴포넌트 검사에서는 실제 React/TSX를 번들링하고 Server Action과 Link만 모의 처리했다. 성공 응답 전에 부모 revision을 갱신해 폼을 재마운트하는 조건, 편집 폼 자체가 사라지는 조건에서도 완료 메시지가 유지됐다. 팀 이름·팀장·재검토/정정 사유의 오류 시 입력 보존, 스크림→공식 전환의 빈 등록 팀/명단과 필수 선택, 보관 팀의 기존 선택·명단·복원 링크, 390×844 화면의 가로 넘침 없음과 링크 키보드 포커스를 확인했다. 이 추가 검사는 실제 Next.js Server Action/RSC 통신·OAuth·Blob 연동을 대체하지 않는다.

활성 변경의 리뷰 보완 작업 8.1~8.5를 완료해 **47/50개 완료**다. 남은 7.1·7.3·7.4는 전체 배포 전환 연습과 실제 Blob 수용/원본 보존 검증이며, 변경은 아카이브하지 않는다. 운영 migration·등록 활성화는 수행하지 않았다.

## 2026-11-02 desktop 복구·확정 교착·대회 폼 보완

desktop의 전송 후 정책 거절은 확정된 롤백에 한해 현재 기기·nonce·claim과 정확한 Blob URL을 재검증하고 job/예약을 같은 트랜잭션으로 pending 복구한다. 기존 `503 temporarily_unavailable` 형태와 `Retry-After: 30`, 상태 조회·같은 예약 재시도를 사용한다. 공유 한도·고정 v1 계약 파일·Windows 앱 코드는 변경하지 않았다. 공식 확정은 교착/직렬화 롤백만 최대 세 번 시도하고, 대회 생성·수정 폼은 native reset 방지로 오류 시 입력을 보존한다.

- PGlite·모의 Blob: 선점 전/다운로드 후 정책 중지, 기존 바인딩 재개와 추가 한도·PUT 없음, 교체된 claim·정리 선점·만료·해제 실패의 보호를 확인했다. 실제 COMMIT 뒤 연결 오류 안에 정책 오류가 중첩된 경우에도 완료 결과를 되돌리지 않는다.
- 실제 PostgreSQL 17: `ingestReplay`와 `mutateTournamentGame(confirm)`을 같은 계정에 실행하고 반대 UUID/PUUID 순서에서 확정의 40P01을 발생시켰다. 재시도 뒤 두 요청이 성공하고 공식 revision 2·귀속 10건·확정 감사 1건·내전 1건이 저장됐다. 기존 경쟁 검사를 포함해 9개가 통과했다.
- 확정 경계: 40P01/40001은 세 번으로 제한하고, 이미 COMMIT된 확정의 연결 오류에 retryable SQL 오류가 중첩돼도 한 번만 실행한다.
- 실제 Chromium·React/TSX와 모의 Server Action: 생성·수정 모두 종료일 오류 후 이름·시작일·종료일·상태가 입력값 그대로 남으며 오류 메시지가 표시됐다. 실제 Next.js RSC 통신·OAuth 검증은 추가 수행하지 않았다.

Node.js 24.22.1, `VITEST_MAX_WORKERS=2`, 격리 PostgreSQL URL을 지정한 `npm run check` 통과: **1,111 tests passed, 93 skipped**. lint·typecheck·production build·desktop 빌드 액션·format 통과, OpenSpec strict 32개 통과. 별도 인증 PostgreSQL·Redis·실제 리플레이 설정이 필요한 검사는 skip 상태다. 임시 PostgreSQL은 검증 후 제거했다. 위키 업로더·연동 요약·출처·log에는 로컬 desktop 복구 범위만 반영했다.

작업 9.1~9.4를 완료해 활성 변경은 **51/54개 완료**다. 7.1·7.3·7.4의 전체 배포 전환과 실제 Blob 수용/원본 보존 검증은 계속 미완료다. 새 migration 추가·운영 적용·원격 게시·아카이브는 수행하지 않았다.

## 2026-11-03 대회 폼 성공 상태와 desktop claim 만료 보완

대회 폼은 성공 카운터와 서버 초기값으로 입력 DOM을 다시 만든다. 생성 성공 후 이름·날짜를 비우고 준비 상태로 돌아가며, 수정 성공 후에는 기존 저장값과 같더라도 서버에서 받은 값을 반영한다. 오류 시 입력 보존과 성공 메시지·링크는 유지한다. desktop 정책 복구는 현재 claim 만료 시각도 검증해 만료·누락된 claim을 pending으로 되돌리지 않는다. 예약·선점·전송 후 정책 거절은 모두 기존 `503 temporarily_unavailable`과 `Retry-After: 30`을 반환한다. 명세 소유 표에는 `tournament-management`의 ADDED 범위를 반영했다.

- 수정 전 PGlite·모의 Blob 검사에서 예약/선점의 대기 헤더 누락과 만료/만료 시각 누락 claim의 pending 복구를 재현했다. 수정 후 desktop 통합 검사 39개가 통과했다. 예약 거절의 예산·감사 rollback, 상태 조회에서 관측한 outcome_unknown의 유지, processing claim·정확한 Blob URL 보존을 확인했다.
- 실제 Chromium에 React/TSX를 번들링하고 Server Action·Link를 모의 처리했다. 생성 성공 후 초기화·연속 생성·빈 필수 입력의 재제출 차단, 수정 성공 후 정규화 값을 확인했다. 서버 값 갱신이 action 응답 전/후이거나 기존과 같아도 동기화됐으며, 네 경우 모두 오류 시 입력과 성공 메시지·링크가 보존됐다. 수정 전에는 네 경우 모두 성공 후 입력 잔류를 재현했다. 실제 Next.js RSC 통신·OAuth 검증은 추가 수행하지 않았다.
- Node.js 24.22.1, `VITEST_MAX_WORKERS=2`, 임시 PostgreSQL 17의 대회 검사 URL로 `npm run check`를 통과했다. **1,114 tests passed, 93 skipped**, 실제 PostgreSQL 경쟁 검사 9개 포함. lint·typecheck·production build·desktop 빌드 액션·format 통과, OpenSpec strict 32개 통과. 인증 PostgreSQL·Redis·실제 리플레이 설정이 필요한 검사는 제외 상태다.

임시 PostgreSQL은 검증 후 제거했다. 관련 사용자·개발·배포·desktop 안내와 로컬 위키 업로더·연동·출처·log를 갱신했다. 작업 10.1~10.3을 완료해 활성 변경은 **54/57개 완료**다. 7.1·7.3·7.4의 전체 배포 전환과 실제 Blob 수용/원본 보존 검증은 미완료로 유지한다. 새 migration·고정 v1 계약·Windows 코드 변경, 운영 적용·원격 게시·아카이브는 수행하지 않았다.

## 2026-11-04 종합 리뷰 보완

11월 3일 검증 기록의 공백 정규화는 모의 Server Action이 만든 응답이었다. 실제 `tournamentInput`과 저장 경로는 유효한 이름의 공백을 그대로 보존한다. 당시 브라우저 검사는 반환된 props 반영을 입증하며 실제 서버 정규화의 증거가 아니다. 안내·활성 명세를 서버 저장값 반영으로 정정했다.

대회 예약 입력 검증 오류는 구체적 사유와 경기 정보 수정 링크를 표시한다. 고정된 맥락으로 재시도·남은 파일 계속하기·파일 재선택을 막고 이전 처리 결과를 보존한다. 링크는 같은 경로에서도 화면을 새로 열어 경기 정보를 다시 선택하게 한다. 처리 중 맥락이 무효화된 경우에도 같은 보호를 적용한다. 파일 자체의 분류 충돌과 기존 내전 재시도 정책은 유지한다.

대회 목록·팀 목록·명단 이력·경기 목록 캐시의 페이지 정규화와 전적 카탈로그 대기 개선은 `improve-redis-cache-efficiency`의 품질 보완 작업으로 관리한다. 공유 캐시의 권한·계정·revision 격리, 외부 카탈로그의 동시성·성공 보관 상한은 보존한다.

검증: Node.js 24.22.1에서 임시 PostgreSQL 17을 지정한 전체 자동 검사 **1,136 tests passed, 93 skipped**(실제 PostgreSQL 경쟁 9개 포함), lint·typecheck·production build·desktop 빌드 액션·Chromium 폼 6개·포맷 통과. 브라우저는 문서의 실행 파일 경로 옵션을 사용했다. 인증 PostgreSQL·실제 Redis·실제 리플레이 설정이 필요한 검사는 제외 상태다. 캐시 회귀는 실제 PGlite와 조회/캐시 함수에 모의 Redis를 연결하며, 카탈로그 장애는 외부 요청 없이 제어 가능한 시계와 모의 fetch로 검사했다.

독립 서브에이전트 3명이 백엔드/캐시, UI/명세, 전체 품질을 교차 리뷰했다. 개발 명령 표의 브라우저 단계 누락을 추가로 수정하고 재확인했으며 최종 잔여 지적은 없었다. 동일 1페이지 요청 6종은 캐시 2개(count·page), DB 조회 2회로 수렴했다. 25패치 장애 재현은 8개 요청·약 2초 뒤 fallback했다. 임시 폼 검사는 저장소 검사로 옮겨 실제 입력 검증과 별도 합성 props 시나리오를 구분한다.

`add-tournament-replay-management`는 57/60개, `improve-redis-cache-efficiency`는 32/38개 완료다. 실제 Blob·전체 배포 전환과 기존 캐시 운영 측정·전환 검증은 미완료로 유지해 두 변경 모두 아카이브하지 않는다. 운영 적용·원격 게시는 수행하지 않았다.

## 2026-11-04 계정 정렬과 만료 정리 보완

내전·대회 ingestion은 PUUID 우선 및 기존 Riot ID fallback을 유지하는 공통 이진 비교 함수를 사용한다. PGlite의 실제 계정 갱신 순서를 기록해 혼합 대소문자 PUUID·기존 Riot ID와 역순 참가자 입력이 두 경로에서 같은 순서로 저장되는지 확인했다. 명단 조회는 빈 값·잘못된 UUID를 DB 조회 전에 거부하고 현재·과거 명단 및 팀 경계를 검증한다.

만료 업로드 정리는 Blob 조회·삭제 대기를 건별 최대 5초와 남은 50초 단조 시간 예산으로 제한하고, 예산 소진 후 새 예약 선점을 멈춘다. PGlite와 제어 가능한 시계로 정지한 list/delete, 늦은 완료, 교체된 claim, 기존 감사 보존, 부분 성공과 다음 실행의 재시도를 검증했다. 네트워크를 차단한 실제 설치 Blob SDK의 반복 503 응답에서도 제한에 도달하면 재시도 가능한 실패로 반환했다. DB 조회·트랜잭션·실패 기록의 전체 시간이나 이미 전송한 삭제의 취소 완료를 보장하지 않으며 실제 Blob 서비스·운영 cron은 검증하지 않았다.

실제 PostgreSQL의 확정/내전 적재 교착 검사는 DB가 선택한 롤백 대상과 무관하게 `40P01` 발생과 두 작업의 성공·단일 확정 revision/감사·완전한 출전자 귀속을 확인한다. 확정 경로 자체의 재시도 성공은 첫 `40P01`/`40001` 오류를 주입한 뒤 실제 PGlite 트랜잭션이 성공하는 두 회귀로 별도 확인하며, 실제 PostgreSQL이 항상 확정 작업을 롤백한다고 가정하지 않는다.

Node.js 26.5.0, 격리 PostgreSQL 17·Redis 7, `VITEST_MAX_WORKERS=2`로 `npm run check` 통과: **1,232 tests passed, 5 skipped**. 인증 PostgreSQL 30개·대회 경쟁 9개와 실제 Redis 검사를 포함하며, 제외는 실제 리플레이 파일 검사 4개와 선택적 성능 workload 1개다. lint·typecheck·production build·desktop 빌드 액션·Chromium 폼 6개·포맷, OpenSpec strict 32개와 수정 범위 교차 검토를 통과했다. Chromium 폼은 DB 저장·권한·Next.js RSC 전송을 격리한 검사다.

이번 수정 작업은 완료했으며 `add-tournament-replay-management`는 61/64개, `improve-redis-cache-efficiency`는 34/40개, `harden-security-scan-findings`는 38/41개 완료다. 기존 전체 배포 전환·실제 Blob 수용·캐시 운영 측정/활성화·운영 유지보수 검증과 아카이브 전 명세 대조는 미완료로 유지한다. 이 조건이 남아 있으므로 세 변경을 아카이브하지 않고 정식 명세 동기화도 완료로 표시하지 않는다.
