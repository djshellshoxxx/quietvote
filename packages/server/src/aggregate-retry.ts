// QV-01-REQ-006: elections whose tally_aggregate append failed after a durable election_close, with a bounded backoff.
// Memory only: after a restart, startup recovery finds them again from the CLOSED state on disk.
// Callers pass monotonic time, so a wall-clock step neither stalls nor floods retries.
const BASE_MS = 1000;
const MAX_MS = 60_000;

export class AggregateRetries {
  private readonly pending = new Map<string, { attempts: number; nextAt: number }>();

  failed(id: string, nowMs: number): void {
    const attempts = (this.pending.get(id)?.attempts ?? 0) + 1;
    this.pending.set(id, { attempts, nextAt: nowMs + Math.min(MAX_MS, BASE_MS * 2 ** (attempts - 1)) });
  }

  has(id: string): boolean {
    return this.pending.has(id);
  }

  done(id: string): void {
    this.pending.delete(id);
  }

  attempts(id: string): number {
    return this.pending.get(id)?.attempts ?? 0;
  }

  due(nowMs: number): string[] {
    return [...this.pending].filter(([, p]) => p.nextAt <= nowMs).map(([id]) => id);
  }
}
