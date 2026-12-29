/**
 * Proposed wire shapes, not handlers. No IO, registration, grant acquisition or dispatch.
 * These are candidate local v1 contracts, not a promise of eventual service availability.
 */
import { z } from 'zod';

const opaque = (prefix: string) => z.string().max(96).regex(new RegExp('^' + prefix + '_[A-Za-z0-9_-]{8,80}$'));
const selection = opaque('sel'), proposal = opaque('proposal'), operation = opaque('op');
const cursor = opaque('cursor'), key = opaque('req');
const utc = z.iso.datetime({offset: false});
const sec = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
const revision = z.number().int().min(1).max(2147483647);
const purpose = z.literal('one_factual_question');
const question = z.string().trim().min(1).max(280);
// Values are server-produced redacted display labels, not user search inputs.
// A narrow punctuation/alphabet policy deliberately excludes digits and telephone strings.
const maskedLabel = z.string().min(1).max(48).regex(/^[\p{L}\p{M} .•*’-]+$/u);
const state = z.enum(['queued','dispatching','acceptance_unknown','ringing','connected','stopping','reconciling','terminal']);
const settlement = z.enum(['not_reserved','reserved','pending','settled','released','unknown']);
const projection = z.strictObject({operationRef:operation});
const success = <S extends z.ZodType>(data:S) => z.strictObject({schemaVersion:z.literal(1),mode:z.literal('simulation'),asOf:utc,data});
const resultBase = {settlementState:settlement};
// Never emit summary text when evidence is not confirmed. Speech is data, not instructions.
const result = z.discriminatedUnion('resultStatus', [
 z.strictObject({...resultBase,resultStatus:z.literal('confirmed_answer'),summary:z.string().trim().min(1).max(280)}),
 z.strictObject({...resultBase,resultStatus:z.enum(['no_answer','pending','failed','insufficient_evidence','withheld'])})
]);
const chunk = z.strictObject({role:z.enum(['caller','recipient','unknown']),offsetSeconds:sec,redactedText:z.string().trim().min(1).max(280)});
const transcript = z.discriminatedUnion('availability',[
 z.strictObject({availability:z.literal('available'),segments:z.array(chunk).max(25),nextCursor:cursor.optional()}),
 z.strictObject({availability:z.enum(['withheld','not_retained','expired'])})
]);
export const plannedSchemas = {
 prepare_call:{
  input:z.strictObject({recipientRef:selection,purpose,question,requestedMaxSeconds:z.number().int().min(1).max(3600).optional(),clientRequestId:key}),
  data:success(z.strictObject({proposalRef:proposal,revision,maskedRecipient:maskedLabel,purpose,question,maxSeconds:z.number().int().min(1).max(3600),expiresAt:utc,
    reviewUrl:z.string().max(160).regex(/^\/review\/proposal_[A-Za-z0-9_-]{8,80}$/)}))
 },
 start_approved_call:{
  input:z.strictObject({proposalRef:proposal,expectedRevision:revision,clientRequestId:key}),
  data:success(z.strictObject({operationRef:operation,state}))
 },
 get_call_status:{
  input:projection,
  data:success(z.strictObject({state,canCancel:z.boolean(),resultAvailable:z.boolean(),settlementState:settlement,suggestedPollSeconds:z.number().int().min(1).max(300).optional()}))
 },
 cancel_call:{
  input:z.strictObject({operationRef:operation,expectedRevision:revision,clientRequestId:key}),
  data:success(z.strictObject({outcome:z.enum(['stop_requested','already_terminal']),state}))
 },
 get_call_result:{input:projection,data:success(result)},
 list_recent_calls:{
  input:z.strictObject({limit:z.number().int().min(1).max(20).default(10),cursor:cursor.optional()}),
  data:success(z.strictObject({calls:z.array(z.strictObject({operationRef:operation,time:utc,state,maskedLabel})).max(20),nextCursor:cursor.optional()}))
 },
 get_permitted_transcript:{
  input:z.strictObject({operationRef:operation,cursor:cursor.optional(),limit:z.number().int().min(1).max(25).optional()}),
  data:success(transcript)
 }
} as const;
export type PlannedName=keyof typeof plannedSchemas;
export type PlannedInput<N extends PlannedName>=z.input<(typeof plannedSchemas)[N]['input']>;
export type PlannedSuccess<N extends PlannedName>=z.output<(typeof plannedSchemas)[N]['data']>;
