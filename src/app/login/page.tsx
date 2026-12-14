import { LoginForm } from "./login-form";

function getMainSignupUrl() {
  const configured = process.env.MAIN_SIGNUP_URL?.trim();
  if (!configured) return null;

  try {
    const url = new URL(configured);
    if (
      ["https:", "http:"].includes(url.protocol) &&
      !url.username &&
      !url.password
    ) {
      return url.href;
    }
  } catch {
    // Invalid optional settings must not disable login.
  }

  return null;
}

const MESSAGES: Record<string, string> = {
  membership: "지정된 Discord 서버의 멤버만 이용할 수 있습니다.",
  cancelled: "Discord 로그인이 취소되었습니다.",
  invalid: "로그인 요청이 만료되었거나 올바르지 않습니다. 다시 로그인하세요.",
  unavailable:
    "Discord 가입 여부를 확인할 수 없습니다. 잠시 후 다시 시도해 주세요.",
  configuration: "로그인 설정에 문제가 있습니다. 운영자에게 문의하세요.",
  throttled: "시도가 너무 많습니다. 잠시 후 다시 시도해 주세요.",
};

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ redirectTo?: string; error?: string }>;
}) {
  const { redirectTo, error } = await searchParams;

  const signupUrl = getMainSignupUrl();
  return (
    <main className="app-shell">
      <section className="login-card">
        <h1 className="login-title">전적 관리</h1>
        {typeof error === "string" && Object.hasOwn(MESSAGES, error) ? (
          <p className="form-error" role="alert">
            {MESSAGES[error]}
          </p>
        ) : null}
        <LoginForm redirectTo={redirectTo ?? "/"} />
        {signupUrl && (
          <>
            <p className="login-signup-divider">아직 모임원이 아니라면?</p>
            <a href={signupUrl} className="login-signup-button">
              가입하기
            </a>
          </>
        )}
      </section>
    </main>
  );
}
