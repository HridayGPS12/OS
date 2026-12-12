export function emailVerificationRequired() {
  return process.env.REQUIRE_EMAIL_VERIFICATION?.trim().toLowerCase() !== "false";
}

