/** Kinds of behavioral evidence ingrain collects from agent sessions. */
export type SignalKind =
  | 'correction' // the developer told the agent it got something wrong
  | 'rejection' // the developer blocked a tool call
  | 'user_modified_edit' // the developer changed an agent edit before accepting it
  | 'noisy_output' // a command flooded the agent's context (token saver)
  | 'instruction'; // a short plain instruction; a rule only once repeated in another session

/** One piece of evidence extracted from an agent transcript. */
export interface Signal {
  source: string; // which agent, e.g. 'claude-code'
  externalId: string; // stable id inside the source, used for dedup
  kind: SignalKind;
  sessionId: string;
  project: string | null; // working directory of the session
  timestamp: string;
  text: string;
  context?: string;
}

export type RuleStatus = 'candidate' | 'approved' | 'rejected';

/** preference = durable standard; task = one-off instruction; unsure = not decided yet. */
export type RuleKind = 'preference' | 'task' | 'unsure';

/** Who decided the kind. Later sources win: user > llm > heuristic. */
export type KindSource = 'heuristic' | 'llm' | 'user' | 'pack';

export interface Rule {
  id: number;
  key: string;
  text: string;
  status: RuleStatus;
  scope: string; // 'global' or an absolute project path
  kind: RuleKind;
  kindSource: KindSource;
  kindReason: string | null;
  origin: string; // 'learned' or 'pack:<id>'
  evidence: number;
  createdAt: string;
  updatedAt: string;
}
