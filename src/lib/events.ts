import { EventEmitter } from 'events';

export interface RealtimeEvent {
  id: number;
  type: string;
  payload: Record<string, unknown>;
  ts: string;
}

class RealtimeBus extends EventEmitter {
  recent: RealtimeEvent[] = [];

  constructor() {
    super();
    this.setMaxListeners(100);
  }

  emitEvent(type: string, payload: Record<string, unknown> = {}): RealtimeEvent {
    const evt: RealtimeEvent = {
      id: Date.now(),
      type,
      payload,
      ts: new Date().toISOString()
    };
    this.recent.push(evt);
    if (this.recent.length > 50) this.recent.shift();
    this.emit('event', evt);
    return evt;
  }
}

const g = globalThis as typeof globalThis & { __jobAgentBus?: RealtimeBus };
export const bus: RealtimeBus = g.__jobAgentBus ?? (g.__jobAgentBus = new RealtimeBus());
