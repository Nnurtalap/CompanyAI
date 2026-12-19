export interface User {
  id: string;
  organization_id: string;
  full_name: string;
  email: string;
  role: 'admin' | 'employee';
  is_active: boolean;
  monthly_token_limit: number;
  department_id: string | null;
  monthly_budget: string | null;
  created_at: string;
}
export interface Organization {
  id: string;
  name: string;
  slug: string;
  timezone: string;
  country_code: string | null;
  region_code: string | null;
  region_name: string | null;
  city: string | null;
}
export interface Employee extends User {
  status: 'active' | 'invited' | 'blocked';
  invitation_expires_at: string | null;
  model_ids: string[];
  used_tokens: number;
}
export interface Model {
  chat_compatible: boolean;
  capability: string;
  capability_reason: string;
  id: string;
  provider_credential_id: string;
  model_identifier: string;
  display_name: string;
  provider: string;
  is_enabled: boolean;
  provider_active: boolean;
  supports_temperature: boolean;
  input_price: string | null;
  output_price: string | null;
}
export interface Provider {
  last_checked_at: string | null;
  check_ok: boolean | null;
  check_message: string | null;
  id: string;
  provider: string;
  base_url: string | null;
  is_active: boolean;
  models: Model[];
  created_at: string;
}
export interface Quota {
  monthly_token_limit: number;
  used_tokens: number;
  reserved_tokens: number;
  remaining_tokens: number;
  period_start: string;
  period_end: string;
  timezone: string;
}
export interface Message {
  sources?: Source[];
  id: string;
  role: 'user' | 'assistant';
  content: string;
  created_at: string;
}
export interface Chat {
  folder_id: string | null;
  assistant_id: string | null;
  use_knowledge: boolean;
  is_favorite: boolean;
  is_pinned: boolean;
  id: string;
  title: string;
  selected_model_id: string | null;
  created_at: string;
  updated_at: string;
  messages?: Message[];
}
export interface Usage {
  duration_ms: number | null;
  id: string;
  model_label: string;
  input_tokens: number;
  output_tokens: number;
  total_tokens: number;
  is_estimated: boolean;
  estimated_cost: string | null;
  status: string;
  created_at: string;
}
export interface Overview {
  employees: number;
  active_employees: number;
  requests: number;
  tokens: number;
  today_tokens: number;
  month_tokens: number;
  estimated_cost: string | null;
  available_models: number;
  period_tokens: number;
  period_requests: number;
  days: { date: string; tokens: number; requests: number }[];
}
export interface AnalyticsRow {
  id: string;
  label: string;
  requests: number;
  input_tokens: number;
  output_tokens: number;
  total_tokens: number;
  estimated_cost: string | null;
}

export interface Department {
  id: string;
  name: string;
  model_ids: string[];
  monthly_budget: string | null;
  members: number;
}
export interface Assistant {
  id: string;
  name: string;
  description: string;
  instructions: string;
  starter_prompt: string;
  model_id: string | null;
  use_knowledge: boolean;
  department_id: string | null;
  is_active: boolean;
}
export interface Source {
  index: number;
  document_id: string;
  name: string;
  locator: string;
  version: number;
  excerpt: string;
}
export interface WorkspaceDocument {
  id: string;
  name: string;
  kind: string;
  chat_id: string | null;
  department_id: string | null;
  size: number;
  version: number;
  updated_at: string;
  chunks?: { locator: string; content: string }[];
  total_chunks?: number;
}
export interface Folder {
  id: string;
  name: string;
}
export interface Notice {
  id: string;
  title: string;
  body: string;
  is_read: boolean;
  created_at: string;
}
export interface CatalogModel {
  identifier: string;
  capability: string;
  chat_compatible: boolean;
  reason: string;
}
