export type Mode = 'review' | 'auto';
export interface ContextFile { path: string; text: string; version: number | null; dirty: boolean; sha256: string }
export interface Change { operation:'write'|'create'|'delete'|'rename'; path:string; content?:string|null; to?:string|null }
export interface Proposal { summary:string; changes:Change[]; bases:Record<string,ContextFile> }
export interface AgentEvent { v:1; taskId:string; requestId:string; type:'state'|'text'|'tool'|'context'|'budget'|'error'; data:unknown }
export interface SessionConfig {
 root:string; apiKey:string; model:string; endpoint?:string; budgetUsd:number;
 taskBudgetUsd?:number; local?:boolean; providerKind?:'openai'|'anthropic'|'responses'; readOnly?:boolean; projectRules?:string[];
 inputUsdPerMillion:number; outputUsdPerMillion:number; maxOutputTokens?:number;
 historyDirectory?:string; sessionId?:string; trusted:boolean; isTrusted?:()=>boolean;
 mode?:Mode; allowApply?:boolean; allowChecks?:boolean;
 buffers?:()=>Promise<Record<string,{text:string;version:number}>>|Record<string,{text:string;version:number}>;
 onProposal?:(proposal:Proposal)=>Promise<{proposalId:string}>;
 onApply?:(request:{proposalId:string})=>Promise<unknown>;
 onCheck?:(request:{language:'typescript'|'python'},signal:AbortSignal)=>Promise<unknown>;
 onEvent?:(event:AgentEvent)=>void;
}
export class AgentSession { constructor(config:SessionConfig); run(prompt:string,context?:string[],onEvent?:(event:AgentEvent)=>void):Promise<{text:string;budget:unknown;model:string;steps:number;engine:string}>; cancel():void; readonly budget:unknown }
export function createSession(config:SessionConfig):AgentSession;
export class Workspace { constructor(root:string,options?:{buffers?:SessionConfig['buffers'];maxBytes?:number;maxFiles?:number;secrets?:string[]}); list():Promise<string[]>; read(path:string):Promise<ContextFile>; context(paths:string[]):Promise<ContextFile[]>; search(query:string):Promise<unknown>;resolve(path:string,options?:{missing?:boolean}):Promise<string> }
export interface RecoveryReport { removed:string[];skipped:{file:string;reason:string}[];errors:{file:string;message:string}[] }
export class DockerExecutor { constructor(config?:{docker?:string;images?:Partial<Record<'typescript'|'python',string>>;timeoutMs?:number;stateDirectory?:string}); recoverOrphans():Promise<RecoveryReport>; available():Promise<{available:boolean;reason?:string}>;run(config:{root?:string;workspace?:Workspace;language:'typescript'|'python';command:string[];signal?:AbortSignal}):Promise<{passed:boolean;exitCode:number|null;log:string;truncated:boolean;reason:string;snapshotSha256:string;durationMs:number}> }
export interface LedgerSnapshot { sessionId:string;limit:number;spent:number;reserved:number;pending:string|null;unknown:boolean;events:Record<string,unknown>[] }
export interface ReconciliationPreview { recoverable:boolean;reason:string;requestId?:string;lockNonce?:string;reserved?:number;spent?:number }
export class Ledger {
 constructor(limit:number,config?:{directory?:string;sessionId?:string});
 initialize():Promise<void>; reserve(value:number,requestId:string):Promise<void>;settle(value:number|null,requestId:string):Promise<void>;snapshot():LedgerSnapshot;
 reconciliation():Promise<ReconciliationPreview>;
 reconcile(config:{requestId:string;lockNonce:string;amountUsd:number;confirmed:true;note:string}):Promise<LedgerSnapshot>;
}
