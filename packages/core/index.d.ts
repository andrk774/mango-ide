export type Mode = 'review' | 'auto';
export interface ContextFile { path: string; text: string; version: number | null; dirty: boolean; sha256: string }
export interface Change { operation:'write'|'create'|'delete'|'rename'; path:string; content?:string|null; to?:string|null }
export interface Proposal { summary:string; changes:Change[]; bases:Record<string,ContextFile> }
export interface AgentEvent { v:1; taskId:string; requestId:string; type:'state'|'text'|'tool'|'context'|'budget'|'error'|'outcome'|'progress'; data:unknown }
interface SessionOptions {
 root:string; apiKey:string; model:string; endpoint?:string; budgetUsd:number;
 taskBudgetUsd?:number; local?:boolean; providerKind?:'openai'|'anthropic'|'responses'; readOnly?:boolean; projectRules?:string[];
 maxOutputTokens?:number;
 /** USD per million tokens by requested model. write covers 5m or unsplit Anthropic writes. */
 cachePrices?:Record<string,{read?:number;write?:number;write1h?:number}>;
 historyDirectory?:string; sessionId?:string; trusted:boolean; isTrusted?:()=>boolean;
 mode?:Mode; allowApply?:boolean; allowChecks?:boolean;
 buffers?:()=>Promise<Record<string,{text:string;version:number}>>|Record<string,{text:string;version:number}>;
 onProposal?:(proposal:Proposal)=>Promise<{proposalId:string}>;
 onApply?:(request:{proposalId:string})=>Promise<unknown>;
 onCheck?:(request:{language:'typescript'|'python'},signal:AbortSignal)=>Promise<unknown>;
 onEvent?:(event:AgentEvent)=>void;
}
export type SessionConfig=SessionOptions & (
 {billingMode?:'usd';inputUsdPerMillion:number;outputUsdPerMillion:number} |
 {billingMode:'keyoneday-pack';providerKind:'anthropic';local:false;endpoint:'https://api.keyoneday.ru/v1';inputUsdPerMillion?:number;outputUsdPerMillion?:number}
);
export interface TokenCounts {
 prompt_tokens:number|null; completion_tokens:number|null; total_tokens:number|null;
 cache_read_input_tokens?:number; cache_creation_input_tokens?:number;
 cache_creation?:{ephemeral_5m_input_tokens:number;ephemeral_1h_input_tokens:number};
 cache_cost_basis?:'input-ceiling';
}
export interface TaskAccounting {
 usage:TokenCounts & { knownTokens:number|null };
 lastStepUsage:Partial<TokenCounts>|null;
 billingMode?:'keyoneday-pack';
 taskCostUsd:number|null; knownCostUsd:number|null;
}
export class AgentSession { constructor(config:SessionConfig); run(prompt:string,context?:string[],onEvent?:(event:AgentEvent)=>void):Promise<TaskAccounting & {text:string;budget:unknown;model:string;steps:number;engine:string}>; cancel():void; readonly budget:unknown }
export function createSession(config:SessionConfig):AgentSession;
export class Workspace { constructor(root:string,options?:{buffers?:SessionConfig['buffers'];maxBytes?:number;maxFiles?:number;secrets?:string[]}); list():Promise<string[]>; read(path:string):Promise<ContextFile>; context(paths:string[]):Promise<ContextFile[]>; search(query:string):Promise<unknown>;resolve(path:string,options?:{missing?:boolean}):Promise<string> }
export interface RecoveryReport { removed:string[];skipped:{file:string;reason:string}[];errors:{file:string;message:string}[] }
export class DockerExecutor { constructor(config?:{docker?:string;images?:Partial<Record<'typescript'|'python',string>>;timeoutMs?:number;stateDirectory?:string}); recoverOrphans():Promise<RecoveryReport>; available():Promise<{available:boolean;reason?:string}>;run(config:{root?:string;workspace?:Workspace;language:'typescript'|'python';command:string[];signal?:AbortSignal}):Promise<{passed:boolean;exitCode:number|null;log:string;truncated:boolean;reason:string;snapshotSha256:string;durationMs:number}> }
export interface LedgerSnapshot { sessionId:string;limit:number;spent:number;reserved:number;pending:string|null;unknown:boolean;events:Record<string,unknown>[] }
export interface ReconciliationPreview { recoverable:boolean;reason:string;requestId?:string;lockNonce?:string;reserved?:number;spent?:number;partCount?:number;knownUsd?:number }
export interface BillingInfo { profile?:string; provider?:string; model?:string; billingMode?:'keyoneday-pack' }
export class Ledger {
 constructor(limit:number,config?:{directory?:string;sessionId?:string});
 initialize():Promise<void>;
 reserve(value:number,requestId:string,info?:BillingInfo):Promise<void>;
 settle(value:number|null,requestId:string,usage?:{total_tokens?:number;parts?:Array<BillingInfo & {costUsd:number|null;tokens?:number}>}):Promise<void>;
 snapshot():LedgerSnapshot;
 reconciliation():Promise<ReconciliationPreview>;
 reconcile(config:{requestId:string;lockNonce:string;amountUsd:number;confirmed:true;note:string}):Promise<LedgerSnapshot>;
}
