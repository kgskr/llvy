# 개발·테스트

[프로젝트 README](../README.md) · [문서 목록](README.md)

## 개발 명령

Node.js 24.x에서 `npm ci`로 의존성을 설치합니다.
앱 실행에 필요한 환경변수는 [배포 안내](deployment.md)를 참고하세요.

| 명령                         | 용도                                                                   |
| ---------------------------- | ---------------------------------------------------------------------- |
| `npm run dev`                | 개발 서버 실행                                                         |
| `npm test`                   | 전체 테스트 실행                                                       |
| `npm run test:watch`         | 파일 변경 시 테스트 재실행                                             |
| `npm run test:integration`   | 저장·업로드·경기 관리 DB 통합 테스트 실행                              |
| `npm run test:auth-postgres` | 실제 PostgreSQL의 인증 경합·검색 통합 테스트                           |
| `npm run test:redis`         | 실제 Redis의 캐시·자동완성 통합 테스트                                 |
| `npm run lint`               | ESLint 검사                                                            |
| `npm run typecheck`          | TypeScript 타입 검사                                                   |
| `npm run build`              | 배포용 빌드                                                            |
| `npm run test:desktop-build` | production 빌드의 승인 폼·Server Action 실행 검사                      |
| `npm run test:tournament-ui` | Chromium에서 실제 대회 폼의 오류·성공 회귀 검사                        |
| `npm run format`             | 코드 포맷 검사                                                         |
| `npm run format:write`       | 코드 포맷 적용                                                         |
| `npm run check`              | 테스트 → 린트 → 타입 → 빌드 → 승인 액션 → 대회 폼 브라우저 → 포맷 검사 |

## 테스트

테스트는 Vitest를 사용하며 구현 파일 가까이에 `*.test.ts`로 둡니다.
기본 DB 테스트는 메모리에서 실행되는 PGlite를 사용하고, Discord와 Blob 등 외부 연동은
모의 처리합니다. 별도 서비스 자격증명 없이 `npm run check`를 실행할 수 있습니다.

`test:desktop-build`는 `npm run build` 이후 생성된 승인 페이지와 Server Action을 실행해 요청 ID 전달, 승인·거절 리다이렉트, 세션·CSRF 거부 전 저장 차단을 확인합니다. Next.js 컴파일 과정의 closure 누락을 잡기 위해 실제 빌드 factory를 사용하되 인증·DB 의존성은 격리된 모의 구현입니다. 빌드 형식이 바뀌어 대상을 찾지 못하면 건너뛰지 않고 실패합니다. 실제 Windows·Discord·Blob 연동 검증을 대신하지 않습니다.

`test:integration`은 일부 DB 테스트만 실행합니다. 전체 테스트는 `npm test`로 실행하세요.
실제 PostgreSQL·Redis 연결이나 리플레이 파일이 필요한 테스트는 해당 설정이 없으면
건너뜁니다. 컨테이너 환경을 구성할 수 있다면 아래 실제 PostgreSQL·Redis 테스트도
함께 실행하세요. DB·캐시 관련 변경은 기본 검사만으로 검증을 끝내지 않습니다.

특정 테스트 파일만 실행하려면 다음과 같이 지정합니다.

```bash
npx vitest run src/lib/champions.test.ts
```

## 웹 다중 업로드 검사

```bash
npx vitest run 'src/app/(app)/upload' src/lib/pending-upload-store.integration.test.ts src/lib/desktop/desktop.integration.test.ts
```

선택 개수·파일 크기 경계, 순차 예약, 부분 성공·중복·실패, 수동 재시도와 재개, 빠른 중복 제출,
시간 초과·페이지 해제·늦은 응답 차단을 검사합니다. 재시도·재개가 중단돼도 뒤쪽 파일의
기존 실패·미실행 사유가 유지되고 다시 실행할 수 있는지 확인합니다. 컴포넌트 렌더링 검사에서는
전송률의 실시간 알림 제외, 재로그인 경고, 불확실 결과 확인 링크, 재시도·계속 버튼 조건을 확인합니다.
`upload-sdk.test.ts`는 설치된 Blob SDK를 외부 연결이 차단된 모의 HTTP 환경에서 실행해
토큰 요청이 끝나지 않아도 큐 잠금이 풀리는지 확인합니다. 내장 `Response` 초기화 뒤 모의 HTTP
처리기를 설치하므로 Node.js 26의 지연 초기화가 이를 교체하지 않습니다. 표준 검사 환경은 Node.js 24이며,
SDK 단독 검사도 Node.js 24와 26의 새 프로세스에서 확인했습니다.
공유 한도 검사는 계정 30/31회·전체 50/51회 경계, 기존 사용량·만료 보존, 웹/desktop 합산을 다룹니다.
이 검사는 실제 브라우저 선택·Blob 서비스·운영 DB 검증을 대신하지 않습니다.
격리 환경의 실제 다중 파일 업로드와 작은 화면 수용 검사는 [배포 안내](deployment.md#웹-다중-업로드-수용-검사)를 따릅니다.

## PostgreSQL·Redis 컨테이너 테스트

Docker, Podman 등 사용 가능한 도구로 테스트용 PostgreSQL 17과 Redis 7 컨테이너를
준비합니다. 특정 컨테이너 도구를 요구하지 않습니다. PostgreSQL에서는 여러 연결 사이의
잠금 경합과 검색 쿼리를, Redis에서는 실제 명령·TTL·캐시 무효화와 자동완성을 검증합니다.
캐시 테스트는 하루 TTL 경계, revision과 업무 변경의 원자적 rollback,
독립 Node 프로세스 간 인덱스 게시 권한·프로세스 종료 복구까지 포함합니다.
캐시 키 스냅샷은 열거 순서와 무관하게 비교하며, admission 회귀에서는 실제 Redis의
키 구성을 유지하면서 반환 순서를 교대로 바꿔 키 추가·삭제 검사도 유지합니다.

컨테이너 포트는 `127.0.0.1`에 연결하고 PostgreSQL DB 이름은 `llvy_auth_test`로 지정합니다.
테스트가 데이터를 초기화하므로 개발·운영 데이터와 분리된 폐기 가능한 인스턴스를 사용하세요.

두 서비스가 연결을 받을 준비가 된 뒤 실행합니다. 아래는 PostgreSQL 포트가 `15439`,
Redis 포트가 `16379`인 예시이며 비밀번호와 포트는 만든 컨테이너 설정에 맞춥니다.

```bash
export LLVY_POSTGRES_TEST_URL="postgres://postgres:local-test-only@127.0.0.1:15439/llvy_auth_test"
export LLVY_REDIS_TEST_URL="redis://127.0.0.1:16379"

npm run test:auth-postgres
npm run test:redis
```

같은 환경변수를 설정한 상태에서 `npm run check`를 실행하면 전체 검사에도 포함됩니다.
전용 테스트 명령은 연결 설정이 없으면 실패합니다. 테스트가 끝나면 컨테이너를 정리하세요.

고정된 2분 간격 전적 재방문 workload의 로컬 비교는 `LLVY_CACHE_BENCHMARK=1`을
추가해 `npm run test:redis`로 실행합니다. 실제 Redis와 PGlite를 사용하며,
운영 네트워크·인증 제공자·에셋 카탈로그 지연을 재현하지 않습니다.

## 실제 리플레이 테스트

실제 `.rofl` 파일로 파싱·저장·조회를 확인하려면 파일 경로를 지정합니다.

```bash
LLVY_REPLAY_FILE="/absolute/path/to/match.rofl" npm run test:replay
```

원본은 읽기만 하며 저장소에 복사하지 않습니다. 인증과 Blob 통신은 모의 처리합니다.
전체 검사에 포함하려면 같은 환경변수로 `npm run check`를 실행하세요.

## 관련 문서

- [내부 구조](architecture.md): 데이터 모델과 주요 처리 흐름
- [OpenSpec](../openspec/README.md): 현재 요구사항과 변경 이력

## 데스크톱 업로드 검사

[데스크톱 서버 안내](desktop-uploader.md)를 참고한다. `VITEST_MAX_WORKERS=2 npm run check`로 기존 웹과 새 API를 검사한다. 실제 localhost PostgreSQL 경쟁 검사는 disposable `llvy_auth_test` DB를 `LLVY_POSTGRES_TEST_URL`로 지정한 뒤 `npm run test:auth-postgres`로 실행한다. 이 명령은 지정한 테스트 테이블을 비운다. Go/Windows 검사는 별도 앱 저장소에서 실행한다.

운영 전체 기기 회수 명령은 `npm run desktop:revoke-all`이다. 기본 실행은 DB에 연결하지 않는 계획 출력이며 적용 조건과 대상 확인 방법은 [전체 기기 회수 명령](desktop-uploader.md#전체-기기-회수-명령)을 따른다. 테스트나 개발 초기화 용도로 실행하지 않는다.

업로더 역할 검사는 `src/lib/uploader-role.integration.test.ts`에서 부여·회수·재부여·승격·탈퇴, 웹/desktop 파일 감사와 삭제 후 귀속 보존을 확인합니다. `test:auth-postgres`에는 동시 부여, admin/uploader 경쟁, 부여자 회수 중 provider 응답, 회수·승격·탈퇴와 최종 저장의 경합이 포함됩니다. 테스트에서 사용하는 Discord·Blob은 모의이며 실제 PostgreSQL 결과와도 별도로 구분합니다. [업로더 역할 검증](validation/2026-10-19-uploader-role.md)을 참고합니다.

## 대회 검사

```bash
npx vitest run src/lib/tournament-management.integration.test.ts src/lib/tournament-replays.integration.test.ts src/lib/tournament-review.integration.test.ts src/lib/replay-migration.integration.test.ts
LLVY_TOURNAMENT_POSTGRES_TEST_URL="postgres://postgres:local-test-only@127.0.0.1:15439/llvy_tournament_test" npx vitest run src/lib/tournament-concurrency.postgres.test.ts
```

두 번째 명령은 이름이 `llvy_tournament_test`인 폐기 가능한 localhost PostgreSQL만 허용하며 대회·경기·계정·인증·예약 테스트 데이터를 초기화합니다. 명단 revision 경쟁, 권한 회수, 기간 수정/복원, 계정 재연결/확정, 내전/대회 해시 경쟁을 검사합니다. 기본 PGlite 검사는 실제 migration·파서·저장·조회·역할·감사 rollback과 기존 데이터 backfill/정지/재개를 다룹니다. Blob 삭제와 desktop 전송은 모의입니다.

실제 브라우저에서는 격리 DB의 가상 세션·명단으로 대회 생성, 5인 등록과 교체, 버전 이력, 동시 수정 오류, 보관/복원, 역할별 코멘트 비노출과 모바일·키보드 사용을 확인합니다. 실제 Blob 전송과 운영 migration은 별도이며 [검증 기록](validation/2026-11-01-tournaments.md)에 범위를 구분합니다.

리뷰 회귀 검사는 정책 차단 전후의 예약·처리·만료 정리, 실패 예약의 예산 rollback, 예약 삭제 후 감사 영역, 재검토·정정의 확정 귀속 해제와 최초 신원 불변을 검사합니다. `0013` backfill은 알 수 있는 최초 기록만 옮기는지 확인합니다. 브라우저에서는 팀·경기 저장 후 revision 갱신에도 완료 메시지가 남는지, 오류 시 입력 보존, 스크림→공식 전환의 명시적 팀 선택과 보관 팀 복원 안내를 확인합니다.

실제 PostgreSQL 검사에는 내전 적재와 공식 확정의 계정 잠금 교착을 만들어 확정 재시도 후 감사·revision·귀속이 한 번만 커밋되는 사례가 포함됩니다. 기본 검사에서 교착/직렬화 실패의 최대 3회 제한과 불확정 COMMIT 미재시도를 확인합니다. `src/lib/desktop/desktop.integration.test.ts`는 전송 중 정책 거절 후 같은 예약 복구, 예산 불변, 교체된 claim·정리 선점·예약/claim 만료·claim 만료 시각 누락·복구 실패의 보호를 검사합니다. 예약·선점·전송 후 정책 거절의 `Retry-After: 30`도 확인합니다. 대회 생성·수정 브라우저 검사에서는 날짜 오류 이후 이름·날짜·상태 보존, 생성 성공 후 빈 입력과 준비 상태, 수정 성공 후 서버 저장값 반영을 확인합니다. 서버 값이 기존과 같거나 action 응답 전후로 갱신돼도 dirty 입력을 남기지 않고 성공 메시지·링크를 유지해야 합니다.

### 대회 폼 브라우저 회귀 검사

`npm ci` 뒤 `npx playwright install chromium`으로 검사 브라우저를 준비합니다. `npm run test:tournament-ui`는 격리된 localhost에서 실제 React/TSX와 `tournamentInput`을 사용해 오류 시 입력 보존·생성 성공 초기화·수정 성공 저장값 반영을 검사합니다. `npm run check`에도 포함됩니다. 기존 Chromium 실행 파일을 사용하려면 `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH`에 경로를 지정합니다. Linux CI에서 시스템 의존성도 필요하면 `npx playwright install --with-deps chromium`을 사용합니다.

하네스는 외부 요청을 차단하며 DB 저장·권한·Next.js RSC 전송을 격리합니다. `mock-*` 사례는 서로 다른 서버 props가 도착하는 시점만 검증하고 실제 이름 정규화를 뜻하지 않습니다. 일반 사례는 실제 입력 검증의 이름 원문 보존을 확인합니다. 브라우저·HTTP 서버·임시 번들은 검사 후 정리합니다.
