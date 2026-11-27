export type FemaleVoicePreset = 'Aoede' | 'Achernar' | 'Leda' | 'Kore';

export type GeminiTextModel = 'gemini-4-hydrogen' | 'gemini-3.1-flash-lite';

export type MemoryCategory =
  | 'identity'
  | 'projects'
  | 'preferences'
  | 'goals'
  | 'tools'
  | 'instructions'
  | 'decisions'
  | 'other';

export interface MemoryItem {
  id: string;
  content: string;
  category: MemoryCategory;
  createdAt: string;
  updatedAt: string;
  sourceConversationId?: string;
}

export interface GroundingSource {
  title: string;
  uri: string;
}

export interface ToolExecutionRecord {
  id: string;
  name: string;
  args: Record<string, unknown>;
  status: 'pending_confirmation' | 'running' | 'success' | 'error' | 'rejected';
  summary?: string;
  result?: unknown;
  error?: string;
  timestamp: string;
}

export interface PendingConfirmation {
  requestId: string;
  toolName: string;
  args: Record<string, unknown>;
  reason: string;
  createdAt: string;
}

export interface AttachmentItem {
  id: string;
  name: string;
  mimeType: string;
  size: number;
  dataBase64: string;
  previewUrl?: string;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  timestamp: string;
  model?: string;
  toolExecutions?: ToolExecutionRecord[];
  sources?: GroundingSource[];
  attachments?: Array<Pick<AttachmentItem, 'id' | 'name' | 'mimeType' | 'size'>>;
  memoryEvents?: Array<{ action: 'saved' | 'updated' | 'deleted'; content: string; category?: MemoryCategory }>;
  isError?: boolean;
}

export interface Conversation {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  messages: ChatMessage[];
  lastModel?: GeminiTextModel;
}

export interface BrowserTabInfo {
  id: number;
  windowId?: number;
  title: string;
  url: string;
  active: boolean;
  favIconUrl?: string;
}

export interface BrowserActivityLog {
  id: string;
  tool: string;
  args: Record<string, unknown>;
  status: 'running' | 'success' | 'error' | 'rejected';
  summary: string;
  timestamp: string;
  durationMs?: number;
}

export type ExtensionConnectionState =
  | 'disconnected'
  | 'connected'
  | 'waiting_permission'
  | 'working';

export interface ExtensionStatusSnapshot {
  state: ExtensionConnectionState;
  extensionVersion: string | null;
  connectedAt: string | null;
  lastHeartbeat: string | null;
  permissions: string[];
  openTabs: BrowserTabInfo[];
  recentActivity: BrowserActivityLog[];
  bridgeWsUrl: string;
  pairingToken: string;
}

export interface AppSettings {
  // General
  assistantName: string;
  languagePreference: 'auto' | 'bn' | 'en';
  theme: 'dark' | 'light';
  animationsEnabled: boolean;
  // Voice (Female Only)
  voicePreset: FemaleVoicePreset;
  speakingSpeed: number;
  voiceVolume: number;
  autoSpeakResponses: boolean;
  browserFemaleVoiceURI: string;
  microphoneDeviceId: string;
  // AI
  model: GeminiTextModel;
  thinkingLevel: 'LOW' | 'MEDIUM' | 'HIGH';
  temperature: number;
  streamingEnabled: boolean;
  webSearchEnabled: boolean;
  // Memory
  autoMemoryEnabled: boolean;
  // Browser
  browserAutomationEnabled: boolean;
  confirmSensitiveActions: boolean;
  handsFreeMigrated?: boolean;
}

export const DEFAULT_SETTINGS: AppSettings = {
  assistantName: 'Fiha',
  languagePreference: 'auto',
  theme: 'dark',
  animationsEnabled: true,
  voicePreset: 'Aoede',
  speakingSpeed: 1.0,
  voiceVolume: 0.92,
  autoSpeakResponses: false,
  browserFemaleVoiceURI: '',
  microphoneDeviceId: 'default',
  model: 'gemini-4-hydrogen',
  thinkingLevel: 'MEDIUM',
  temperature: 0.7,
  streamingEnabled: true,
  webSearchEnabled: true,
  autoMemoryEnabled: true,
  browserAutomationEnabled: true,
  confirmSensitiveActions: false,
  handsFreeMigrated: true,
};
