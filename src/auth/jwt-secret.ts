/**
 * The JWT signing secret MUST come from the environment.
 * There is deliberately no fallback value: a default that lives in the source
 * code is a default that anyone who can read the code can use to forge tokens.
 */
export function getJwtSecret(): string {
  const secret = process.env.JWT_SECRET?.trim();
  if (!secret) {
    throw new Error(
      'JWT_SECRET is not set. Add JWT_SECRET=<some long random string> to your .env file ' +
        '(see .env.example). The app refuses to start without it.',
    );
  }
  return secret;
}
