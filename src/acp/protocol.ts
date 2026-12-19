export type JsonValue =
  | string
  | number
  | boolean
  | null
  | JsonValue[]
  | { [key: string]: JsonValue };

export interface SessionMode {
  id: string;
  name: string;
}

export interface ConfigOption {
  id: string;
  name: string;
  category?: string;
  type?: string;
  currentValue?: string;
  options?: Array<{ value: string; name: string }>;
}

export interface NewSessionResult {
  sessionId: string;
  modes?: { currentModeId: string; availableModes: SessionMode[] };
  configOptions?: ConfigOption[];
}

export interface PromptResult {
  stopReason: string;
}

export interface ContentBlock {
  type: string;
  text?: string;
}

export interface PlanEntry {
  content: string;
  status?: string;
}

export interface SessionUpdate {
  sessionUpdate: string;
  content?: ContentBlock;
  toolCallId?: string;
  status?: string;
  title?: string;
  kind?: string;
  entries?: PlanEntry[];
  used?: number;
  size?: number;
  modeId?: string;
}

export interface PermissionOption {
  optionId: string;
  name: string;
  kind?: string;
}

export interface PermissionRequestParams {
  sessionId: string;
  toolCall?: { toolCallId?: string; title?: string; kind?: string; status?: string };
  options?: PermissionOption[];
}