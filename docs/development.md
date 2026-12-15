# 개발·테스트

[프로젝트 README](../README.md) · [문서 목록](README.md)

## 개발 명령

Node.js 24.x에서 `npm ci`로 의존성을 설치합니다.
앱 실행에 필요한 환경변수는 [배포 안내](deployment.md)를 참고하세요.

| 명령                         | 용도                                                                       |
| ---------------------------- | -------------------------------------------------------------------------- |
| `npm run dev`                | 개발 서버 실행                                                             |
| `npm test`                   | 전체 테스트 실행                                                           |
| `npm run test:watch`         | 파일 변경 시 테스트 재실행                                                 |
| `npm run test:integration`   | 저장·업로드·경기 관리 DB 통합 테스트 실행                                  |
| `npm run test:auth-postgres` | 실제 PostgreSQL의 인증 경합·검색 통합 테스트                               |
| `npm run test:redis`         | 실제 Redis의 캐시·자동완성 통합 테스트                                     |
| `npm run lint`               | ESLint 검사                                                                |
| `npm run typecheck`          | TypeScript 타입 검사                                                       |
| `npm run build`              | 배포용 빌드                                                                |
| `npm run test:desktop-build` | production 빌드의 승인 폼·Server Action 실행 검사                          |
| `npm run test:upload-ui`     | Chromium에서 내전 업로드와 중복 결과 검사                                  |
| `npm run format`             | 코드 포맷 검사                                                             |
| `npm run format:write`       | 코드 포맷 적용                                                             |
| `npm run check`              | 테스트 → 린트 → 타입 → 빌드 → 승인 액션 → 내전 업로드 브라우저 → 포맷 검사 |

## 테스트

테스트는 Vitest를 사용하며 구현 파일 가까이에 `*.test.ts`로 둡니다.
기본 DB 테스트는 메모리에서 실행되는 PGlite를 사용하고, Discord와 Blob 등 외부 연동은
모의 처리합니다. 별도 서비스 자격증명 없이 `npm run check`를 실행할 수 있습니다.

`test:desktop-build`는 `npm run build` 이후 생성된 승인 페이지와 Server Action을 실행해 요청 ID 전달, 승인·거절 리다이렉트, 세션·CSRF 거부 전 저장 차단을 확인합니다. Next.js 컴파일 과정의 closure 누락을 잡기 위해 실제 빌드 factory를 사용하되 인증·DB 의존성은 격리된 모의 구현입니다. 빌드 형식이 바뀌어 대상을 찾지 못하면 건너뛰지 않고 실패합니다. 실제 Windows·Discord·Blob 연동 검증을 대신하지 않습니다.
프로덕션 빌드에서 테스트가 모듈을 식별하고 모의 의존성을 연결할 수 있도록 `next.config.ts`에서 `experimental.turbopackMangleExportNames`를 `false`로 설정합니다.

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
기본 무제한 모드에서 소진된 카운터를 무시하고 변경하지 않는지 확인합니다. 한도를 켠 검사는 계정 60/61회·전체 200/201회 경계, 기존 사용량·만료 보존, 웹/desktop 합산을 다룹니다.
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

컨테이너 포트는 `127.0.0.1`에 연결하고 PostgreSQL DB 이름은 `replay_auth_test`로 지정합니다.
테스트가 데이터를 초기화하므로 개발·운영 데이터와 분리된 폐기 가능한 인스턴스를 사용하세요.

두 서비스가 연결을 받을 준비가 된 뒤 실행합니다. 아래는 PostgreSQL 포트가 `15439`,
Redis 포트가 `16379`인 예시이며 비밀번호와 포트는 만든 컨테이너 설정에 맞춥니다.

```bash
export REPLAY_POSTGRES_TEST_URL="postgres://postgres:local-test-only@127.0.0.1:15439/replay_auth_test"
export REPLAY_REDIS_TEST_URL="redis://127.0.0.1:16379"

npm run test:auth-postgres
npm run test:redis
```

같은 환경변수를 설정한 상태에서 `npm run check`를 실행하면 전체 검사에도 포함됩니다.
전용 테스트 명령은 연결 설정이 없으면 실패합니다. 테스트가 끝나면 컨테이너를 정리하세요.

고정된 2분 간격 전적 재방문 workload의 로컬 비교는 `REPLAY_CACHE_BENCHMARK=1`을
추가해 `npm run test:redis`로 실행합니다. 실제 Redis와 PGlite를 사용하며,
운영 네트워크·인증 제공자·에셋 카탈로그 지연을 재현하지 않습니다.

## 실제 리플레이 테스트

실제 `.rofl` 파일로 파싱·저장·조회를 확인하려면 파일 경로를 지정합니다.

```bash
REPLAY_REPLAY_FILE="/absolute/path/to/match.rofl" npm run test:replay
```

원본은 읽기만 하며 저장소에 복사하지 않습니다. 인증과 Blob 통신은 모의 처리합니다.
전체 검사에 포함하려면 같은 환경변수로 `npm run check`를 실행하세요.

## 관련 문서

- [내부 구조](architecture.md): 데이터 모델과 주요 처리 흐름
- [OpenSpec](../openspec/README.md): 현재 요구사항과 변경 이력

## 데스크톱 업로드 검사

[데스크톱 서버 안내](desktop-uploader.md)를 참고한다. `VITEST_MAX_WORKERS=2 npm run check`로 기존 웹과 새 API를 검사한다. 실제 localhost PostgreSQL 경쟁 검사는 disposable `replay_auth_test` DB를 `REPLAY_POSTGRES_TEST_URL`로 지정한 뒤 `npm run test:auth-postgres`로 실행한다. 이 명령은 지정한 테스트 테이블을 비운다. Go/Windows 검사는 별도 앱 저장소에서 실행한다.

운영 전체 기기 회수 명령은 `npm run desktop:revoke-all`이다. 기본 실행은 DB에 연결하지 않는 계획 출력이며 적용 조건과 대상 확인 방법은 [전체 기기 회수 명령](desktop-uploader.md#전체-기기-회수-명령)을 따른다. 테스트나 개발 초기화 용도로 실행하지 않는다.

게스트 분류·권한·페이지 경계와 전적 보존은 `src/lib/management-refinements.integration.test.ts`에서, 게스트 등록·해제 후 캐시 갱신은 `npm run test:redis`에서 확인합니다.

업로더 역할 검사는 `src/lib/uploader-role.integration.test.ts`에서 부여·회수·재부여·승격·탈퇴, 웹/desktop 파일 감사, 최초 등록자와 중복 제출자 구분, 영구 삭제 실패 시 롤백, 삭제 후 귀속 보존과 재등록을 확인합니다. `test:auth-postgres`에는 동시 부여, admin/uploader 경쟁, 부여자 회수 중 provider 응답, 회수·승격·탈퇴와 최종 저장의 경합이 포함됩니다. 테스트에서 사용하는 Discord·Blob은 모의이며 실제 PostgreSQL 결과와도 별도로 구분합니다. [업로더 역할 검증](validation/2026-10-19-uploader-role.md)을 참고합니다.

## 내전 저장 검사

```bash
REPLAY_INGEST_POSTGRES_TEST_URL="postgres://postgres:local-test-only@127.0.0.1:15439/replay_ingest_test" npx vitest run src/lib/replay-concurrency.postgres.test.ts
```

위 테스트는 로컬의 폐기 가능한 `replay_ingest_test` DB에서 게임·인증·예약 데이터를 초기화합니다. 마이그레이션 재실행, 동일 파일 경쟁, 제외 경기의 원본 유지, 쓰기 일시 중지와 재개를 검사합니다.

`npm ci` 후 `npx playwright install chromium`으로 브라우저를 준비하세요. `npm run build` 후 `npm run test:upload-ui`로 이전 경로의 404 응답과 모바일·데스크톱 폭에서 순차 업로드 및 경기 링크를 검사합니다. 업로드 전송과 상세 페이지는 모의 응답을 사용합니다.
