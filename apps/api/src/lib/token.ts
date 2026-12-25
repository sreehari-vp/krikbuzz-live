import { SignJWT, jwtVerify } from "jose";

const issuer = "krikbuzz-live";
const audience = "krikbuzz-live-web";
export const tokenLifetime = "12h";

export async function issueToken(
  userId: string,
  secret: string,
): Promise<string> {
  return new SignJWT({})
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(userId)
    .setIssuer(issuer)
    .setAudience(audience)
    .setIssuedAt()
    .setExpirationTime(tokenLifetime)
    .sign(new TextEncoder().encode(secret));
}

export async function readToken(
  token: string,
  secret: string,
): Promise<string> {
  const { payload } = await jwtVerify(token, new TextEncoder().encode(secret), {
    algorithms: ["HS256"],
    issuer,
    audience,
  });
  if (typeof payload.sub !== "string") throw new Error("Invalid subject");
  return payload.sub;
}
