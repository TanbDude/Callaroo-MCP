/** Mocked typed Callaroo projection boundary. No real HTTP requests or bearer forwarding. */
import { z } from "zod/v4";
import { balanceData, errorOutput } from "../contracts/v1.js";
import type { AccountSnapshot, DemoPrincipal, ReadOnlyDemoDomain, SnapshotResult } from "../domain-client.js";
import { FakeDomain } from "../testing/fake-domain.js";
import type { FixtureAuthorization, LinkedPrincipal } from "./fixture-authorization.js";

export const accountRoute = "/v1/personal/account" as const;
export const projectionSuccess=z.strictObject({
  mode:z.literal("simulation"),subject:z.string().min(1).max(100),accountRef:z.string().min(1).max(100),grantId:z.string().min(1).max(100),
  snapshot:z.strictObject({asOf:z.iso.datetime(),paid:z.boolean(),dedicatedLineActive:z.boolean(),balance:balanceData.optional()}),
});
const projectionFailure=z.strictObject({mode:z.literal("simulation"),error:errorOutput.shape.error.shape.code});
export type ProjectionRequest=Readonly<{method:"GET";route:typeof accountRoute;principal:LinkedPrincipal}>;
/** Response remains unknown until validated; the method and route are fixed, no arbitrary URL or mutating method. */
export interface MockProjectionTransport { readonly mode:"simulation";read(req:ProjectionRequest):unknown; }
export type FixtureFault="none"|"offline"|"malformed"|"foreign"|"stale"|"inconsistent";
export class FakeProjectionTransport implements MockProjectionTransport {
  readonly mode="simulation" as const;
  readonly domain=new FakeDomain();
  #count=0;
  #fault:FixtureFault="none";
  constructor(private readonly auth:FixtureAuthorization){}
  get requestCount(){return this.#count;}
  setFaultForTest(fault:FixtureFault){this.#fault=fault;}
  read(req:ProjectionRequest):unknown {
    this.#count++;
    if (req.method!=="GET" || req.route!==accountRoute || !this.auth.isCurrent(req.principal)) return {mode:"simulation",error:"SCOPE_REQUIRED"};
    if(this.#fault==="offline") throw new Error("Injected synthetic offline fault");
    const r=this.domain.readAccount(req.principal);
    if (!r.ok) return {mode:"simulation",error:r.code};
    if(this.#fault==="malformed") return {mode:"simulation",snapshot:{}};
    const snapshot=this.#fault==="stale"?{...r.snapshot,asOf:"2020-01-01T00:00:00Z"}
      :this.#fault==="inconsistent"&&r.snapshot.balance?{...r.snapshot,balance:{...r.snapshot.balance,spendableSeconds:r.snapshot.balance.availableSeconds+1}}:r.snapshot;
    return {mode:"simulation",subject:req.principal.subject,
      accountRef:this.#fault==="foreign"?"fictional-foreign-account":req.principal.accountRef,
      grantId:req.principal.grantId,snapshot};
  }
}
const unavailable=()=>({ok:false,code:"TEMPORARILY_UNAVAILABLE"} as const);
export class ScopedAccountClient implements ReadOnlyDemoDomain {
  readonly mode="simulation" as const;
  constructor(private readonly auth:FixtureAuthorization,private readonly linked:LinkedPrincipal,private readonly transport:MockProjectionTransport){}
  readAccount(principal:DemoPrincipal):SnapshotResult {
    if(principal!==this.linked || !this.auth.isCurrent(this.linked) || this.transport.mode!=="simulation") return {ok:false,code:"SCOPE_REQUIRED"};
    try {
      const raw=this.transport.read({method:"GET",route:accountRoute,principal:this.linked});
      if(!this.auth.isCurrent(this.linked)) return {ok:false,code:"SCOPE_REQUIRED"};
      return validateScopedProjection(this.auth,this.linked,raw);
    } catch{return unavailable();}
  }
}

/** Validate either transport at the same post-read grant and freshness boundary. */
export function validateScopedProjection(auth:FixtureAuthorization,principal:LinkedPrincipal,raw:unknown):SnapshotResult {
  if(!auth.isCurrent(principal))return {ok:false,code:"SCOPE_REQUIRED"};
  const failure=projectionFailure.safeParse(raw);
  if(failure.success)return {ok:false,code:failure.data.error};
  const parsed=projectionSuccess.safeParse(raw);
  if(!parsed.success)return unavailable();
  const p=parsed.data;
  if(p.subject!==principal.subject||p.accountRef!==principal.accountRef||p.grantId!==principal.grantId)return unavailable();
  const s=p.snapshot,age=auth.now()*1000-Date.parse(s.asOf);
  if(!Number.isFinite(age)||age<0||age>15*60*1000)return unavailable();
  if(s.balance&&(Date.parse(s.balance.periodEndsAt)<=auth.now()*1000||
    (s.balance.spendableSeconds??s.balance.availableSeconds)>s.balance.availableSeconds))return unavailable();
  const snapshot:AccountSnapshot=Object.freeze({asOf:s.asOf,paid:s.paid,dedicatedLineActive:s.dedicatedLineActive,
    ...(s.balance?{balance:Object.freeze({...s.balance})}:{})});
  return {ok:true,snapshot};
}
