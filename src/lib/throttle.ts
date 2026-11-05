/** Shared token bucket: rate 0 = unlimited. Debt-based so large chunks never deadlock. */
export class Bucket {
  private rate = 0;
  private tokens = 0;
  private last = Date.now();
  setRate(bytesPerSecond: number) { this.rate = Math.max(0, bytesPerSecond); this.tokens = Math.min(this.tokens, this.rate); }
  async take(n: number, signal?: AbortSignal) {
    if (!this.rate) return;
    const now = Date.now();
    this.tokens = Math.min(this.rate, this.tokens + (now - this.last) / 1000 * this.rate);
    this.last = now;
    this.tokens -= n;
    if (this.tokens >= 0) return;
    const wait = Math.min(2000, -this.tokens / this.rate * 1000);
    await new Promise<void>(resolve => {
      const t = setTimeout(resolve, wait);
      signal?.addEventListener('abort', () => { clearTimeout(t); resolve(); }, { once: true });
    });
  }
}
