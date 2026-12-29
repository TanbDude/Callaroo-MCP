/** Test-only, loopback-bound OAuth issuer. NO real login, consent or deployment. */
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { createLocalJWKSet, decodeJwt, exportJWK, generateKeyPair, jwtVerify, SignJWT, type CryptoKey, type JWK, type JWTPayload } from "jose";
import { z } from "zod/v4";
import { fixturePrincipal, type FixtureName } from "../testing/fake-domain.js";
import type { DemoPrincipal } from "../domain-client.js";

export const scope = "account:read" as const;
const clients = Object.freeze({
  "fixture-ready": "ready", "fixture-ready-secondary": "ready", "fixture-other": "other", "fixture-unavailable": "unavailable",
  "fixture-exhausted": "exhausted",
} as const satisfies Record<string, FixtureName>);
export type FixtureClientId = keyof typeof clients;
const random = () => randomBytes(24).toString("base64url");
const verifierPattern = /^[A-Za-z0-9._~-]{43,128}$/;
const challengePattern = /^[A-Za-z0-9_-]{43}$/;
const statePattern = /^[A-Za-z0-9_-]{24,128}$/;
export const pkceChallenge = (verifier: string) => createHash("sha256").update(verifier, "ascii").digest("base64url");
const equal = (a: string, b: string) => {
  const x = Buffer.from(a); const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};
export class FixtureOAuthError extends Error {
  constructor(readonly code: "invalid_request" | "invalid_client" | "invalid_grant" | "invalid_scope" | "unsupported_grant_type") { super(code); }
}
export type LinkedPrincipal = DemoPrincipal & Readonly<{
  issuer: string; audience: string; clientId: string; grantId: string; grantVersion: number;
  tokenId: string; expiresAt: number;
}>;
type Grant = { client: FixtureClientId; principal: DemoPrincipal; version: number; active: boolean };
type Code = { client: FixtureClientId; challenge: string; redirect: string; resource: string; expires: number; grantId: string };
type Issued = { grantId: string; expires: number; active: boolean };
const claims = z.strictObject({
  iss: z.string(), aud: z.string(), sub: z.string(), client_id: z.string(), scope: z.literal(scope),
  grant_id: z.string(), grant_ver: z.int().positive(), jti: z.string(), iat: z.int().nonnegative(),
  exp: z.int().nonnegative(),
});
function isClient(id: string): id is FixtureClientId { return Object.hasOwn(clients, id); }
function exactKeys(input: URLSearchParams, required: readonly string[]) {
  const keys = [...input.keys()];
  if (keys.length !== required.length || new Set(keys).size !== keys.length ||
      !required.every(k => input.has(k))) throw new FixtureOAuthError("invalid_request");
}
function val(input: URLSearchParams, key: string): string {
  const value = input.get(key);
  if (!value || value.length > 2048) throw new FixtureOAuthError("invalid_request");
  return value;
}
export class FixtureAuthorization {
  readonly issuer: string;
  readonly audience: string;
  readonly callback: string;
  readonly resourceMetadata: string;
  readonly issuerMetadata: string;
  readonly jwksUri: string;
  #key: CryptoKey;
  #jwks: JWK;
  #resolver: ReturnType<typeof createLocalJWKSet>;
  #codes = new Map<string, Code>();
  #grants = new Map<string, Grant>();
  #issued = new Map<string, Issued>();
  #validPrincipals = new WeakSet<object>();
  readonly clock: () => number;
  private constructor(origin: string, clock: () => number, key: CryptoKey, jwk: JWK) {
    const u = new URL(origin);
    if (u.protocol !== "http:" || u.hostname !== "127.0.0.1" || !u.port || u.origin !== origin) throw new Error("Fixture issuer requires a canonical loopback origin");
    this.issuer = origin + "/fixture-issuer";
    this.audience = origin + "/mcp";
    this.callback = origin + "/fixture-client/callback";
    this.resourceMetadata = origin + "/.well-known/oauth-protected-resource/mcp";
    this.issuerMetadata = origin + "/.well-known/oauth-authorization-server/fixture-issuer";
    this.jwksUri = this.issuer + "/jwks";
    this.clock = clock; this.#key = key; this.#jwks = jwk;
    this.#resolver = createLocalJWKSet({keys:[jwk]});
  }
  static async create(origin: string, clock: () => number): Promise<FixtureAuthorization> {
    const {privateKey,publicKey} = await generateKeyPair("ES256");
    const jwk = { ...await exportJWK(publicKey), kid: "fixture-" + random(), alg: "ES256", use: "sig" };
    return new FixtureAuthorization(origin,clock,privateKey,jwk);
  }
  now(): number { return Math.floor(this.clock()/1000); }
  metadata() { return {
    issuer: this.issuer, authorization_endpoint: this.issuer+"/authorize", token_endpoint: this.issuer+"/token",
    revocation_endpoint: this.issuer+"/revoke", jwks_uri: this.jwksUri, scopes_supported:[scope],
    response_types_supported:["code"], grant_types_supported:["authorization_code"],
    token_endpoint_auth_methods_supported:["none"], revocation_endpoint_auth_methods_supported:["none"],
    code_challenge_methods_supported:["S256"], authorization_response_iss_parameter_supported:true,
  }; }
  protectedResource() { return { resource:this.audience,authorization_servers:[this.issuer],scopes_supported:[scope],bearer_methods_supported:["header"] }; }
  publicJwks() { return {keys:[{...this.#jwks}]}; }
  /** Models a preselected fictional authenticated owner and consent; not an interactive login. */
  authorize(q: URLSearchParams): URL {
    exactKeys(q,["response_type","client_id","redirect_uri","resource","scope","state","code_challenge","code_challenge_method"]);
    const client = val(q,"client_id"), redirect = val(q,"redirect_uri");
    if (!isClient(client)) throw new FixtureOAuthError("invalid_client");
    if (redirect!==this.callback || val(q,"response_type")!=="code" || val(q,"resource")!==this.audience ||
       val(q,"code_challenge_method")!=="S256" || !challengePattern.test(val(q,"code_challenge")) || !statePattern.test(val(q,"state"))) {
      throw new FixtureOAuthError("invalid_request");
    }
    if (val(q,"scope")!==scope) throw new FixtureOAuthError("invalid_scope");
    if (this.#codes.size>=512 || this.#grants.size>=512) throw new FixtureOAuthError("invalid_request");
    const grantId=random(), code=random();
    this.#grants.set(grantId,{active:true,version:1,client,principal:fixturePrincipal(clients[client])});
    this.#codes.set(code,{client,challenge:val(q,"code_challenge"),redirect,resource:this.audience,expires:this.now()+60,grantId});
    const target=new URL(redirect);
    target.searchParams.set("code",code);target.searchParams.set("state",val(q,"state"));target.searchParams.set("iss",this.issuer);
    return target;
  }
  async exchange(q: URLSearchParams) {
    exactKeys(q,["grant_type","code","client_id","redirect_uri","code_verifier","resource"]);
    if (val(q,"grant_type")!=="authorization_code") throw new FixtureOAuthError("unsupported_grant_type");
    const code=val(q,"code"), row=this.#codes.get(code), verifier=val(q,"code_verifier");
    if (!row || row.expires<=this.now() || row.client!==val(q,"client_id") || row.redirect!==val(q,"redirect_uri") ||
        row.resource!==val(q,"resource") || !verifierPattern.test(verifier) ||
        !equal(row.challenge,pkceChallenge(verifier))) throw new FixtureOAuthError("invalid_grant");
    const grant=this.#grants.get(row.grantId);
    if (!grant?.active || grant.client!==row.client) throw new FixtureOAuthError("invalid_grant");
    // Delete before await so concurrent redemption cannot create a second token.
    this.#codes.delete(code);
    const id=random(), iat=this.now(), expires=iat+120;
    const payload={iss:this.issuer,aud:this.audience,sub:grant.principal.subject,client_id:grant.client,
      scope,grant_id:row.grantId,grant_ver:grant.version,jti:id,iat,exp:expires};
    const token=await this.#sign(payload);
    this.#issued.set(id,{grantId:row.grantId,expires,active:true});
    return {access_token:token,token_type:"Bearer",expires_in:120,scope};
  }
  async #sign(payload: JWTPayload): Promise<string> {
    return new SignJWT(payload).setProtectedHeader({alg:"ES256",kid:this.#jwks.kid!,typ:"at+jwt"}).sign(this.#key);
  }
  /** Negative-claim test injection; deliberately NOT an HTTP route. Ephemeral fixture key only. */
  async signVariantForTest(token:string, overrides:JWTPayload): Promise<string> {
    if (!(await this.verifyAccessToken(token))) throw new Error("Valid fixture token required");
    return this.#sign({...decodeJwt(token),...overrides});
  }
  async verifyAccessToken(token:string): Promise<LinkedPrincipal|null> {
    if (typeof token!=="string" || token.length>4096 || !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(token)) return null;
    try {
      const {payload}=await jwtVerify(token,this.#resolver,{
        algorithms:["ES256"],typ:"at+jwt",issuer:this.issuer,audience:this.audience,
        requiredClaims:["iss","aud","sub","client_id","scope","grant_id","grant_ver","jti","iat","exp"],
        currentDate:new Date(this.now()*1000),clockTolerance:0,maxTokenAge:120,
      });
      const c=claims.parse(payload);
      const grant=this.#grants.get(c.grant_id), issued=this.#issued.get(c.jti);
      if (!grant?.active || !issued?.active || issued.grantId!==c.grant_id || issued.expires!==c.exp ||
          c.iat>this.now() || c.exp-c.iat!==120 || c.exp<=this.now() || grant.version!==c.grant_ver ||
          grant.client!==c.client_id || grant.principal.subject!==c.sub) return null;
      const principal=Object.freeze({...grant.principal,issuer:c.iss,audience:c.aud,clientId:c.client_id,
        grantId:c.grant_id,grantVersion:c.grant_ver,tokenId:c.jti,expiresAt:c.exp});
      this.#validPrincipals.add(principal);
      return principal;
    } catch { return null; }
  }
  isCurrent(p:LinkedPrincipal):boolean {
    if (!this.#validPrincipals.has(p)) return false;
    const grant=this.#grants.get(p.grantId), issued=this.#issued.get(p.tokenId);
    return !!grant?.active && !!issued?.active && issued.grantId===p.grantId && issued.expires===p.expiresAt &&
      p.expiresAt>this.now() && grant.version===p.grantVersion && grant.client===p.clientId &&
      grant.principal.subject===p.subject && grant.principal.accountRef===p.accountRef &&
      p.scope===scope && p.issuer===this.issuer && p.audience===this.audience;
  }
  revokeGrant(p:LinkedPrincipal): boolean {
    if (!this.isCurrent(p)) return false;
    const grant=this.#grants.get(p.grantId)!;
    grant.active=false;grant.version++;return true;
  }
  async revoke(q:URLSearchParams): Promise<void> {
    exactKeys(q,["token","client_id"]);
    const p=await this.verifyAccessToken(val(q,"token"));
    // Revocation is nonrevealing; only same-client token possession can revoke this fixture token.
    if (p && p.clientId===val(q,"client_id")) this.#issued.get(p.tokenId)!.active=false;
  }
}
