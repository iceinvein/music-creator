export type EventListener = () => void;

export class EventNotifier {
  private readonly conversations = new Map<string, Set<EventListener>>();
  private readonly global = new Set<EventListener>();

  subscribe(conversationId: string, listener: EventListener): () => void {
    const listeners = this.conversations.get(conversationId) ?? new Set();
    listeners.add(listener);
    this.conversations.set(conversationId, listeners);
    return () => {
      listeners.delete(listener);
      if (listeners.size === 0) this.conversations.delete(conversationId);
    };
  }

  subscribeAll(listener: EventListener): () => void {
    this.global.add(listener);
    return () => this.global.delete(listener);
  }

  notify(conversationId: string): void {
    for (const listener of this.conversations.get(conversationId) ?? []) {
      listener();
    }
    for (const listener of this.global) listener();
  }
}
