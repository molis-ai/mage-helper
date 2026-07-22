import { Channel, invoke } from '@tauri-apps/api/core';

export interface CalendarEvent {
  id: string;
  title: string;
  start: string;
  end: string;
  meeting_url: string | null;
  attendees: string[];
  location: string | null;
}

export interface ProviderInfo {
  id: string;
  name: string;
  base_url: string;
  default_model: string;
  has_key: boolean;
}

export interface ChatMessage {
  role: string;
  content: string;
}

export interface TokenChunk {
  content: string;
}

export const getUpcomingEvents = (minutes: number) =>
  invoke<CalendarEvent[]>('get_upcoming_events', { minutes });

export const prepareMeeting = (
  provider: string,
  model: string | null,
  event: CalendarEvent,
) => invoke<string>('prepare_meeting', { provider, model, event });

export const chatStream = (
  provider: string,
  model: string | null,
  message: string,
  history: ChatMessage[],
  onToken: (c: TokenChunk) => void,
) => {
  const channel = new Channel<TokenChunk>();
  channel.onmessage = onToken;
  return invoke<void>('chat_stream', { provider, model, message, history, onToken: channel });
};

export const saveApiKey = (provider: string, key: string) =>
  invoke<void>('save_api_key', { provider, key });

export const deleteApiKey = (provider: string) =>
  invoke<void>('delete_api_key', { provider });

export const listProviders = () => invoke<ProviderInfo[]>('list_providers');

export const testApiKey = (provider: string) => invoke<boolean>('test_api_key', { provider });
