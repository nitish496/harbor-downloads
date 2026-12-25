function sleep(ms: number, signal?: AbortSignal) {
  return new Promise<void>(resolve => {
    const done = () => { clearTimeout(t); signal?.removeEventListener('abort', done); resolve(); };
    const t = setTimeout(done, ms);
    signal?.addEventListener('abort', done, { once: true });
  });
}

/** Shared token bucket: rate 0 = unlimited. Debt-based so large chunks never deadlock. */
export class Bucket {
  private rate = 0;
  private tokens = 0;
  private last = Date.now();
  setRate(bytesPerSecond: number) { this.rate = Math.max(0, bytesPerSecond); this.tokens = Math.min(this.tokens, this.rate); }
  async take(n: number, signal?: AbortSignal) {
    if (!this.rate) return;
    this.refill();
    this.tokens -= n;
    // Wait until the shared debt is paid. Short sleeps, so a raised or removed limit applies right away.
    while (this.rate && this.tokens < 0 && !signal?.aborted) {
      await sleep(Math.min(500, -this.tokens / this.rate * 1000), signal);
      this.refill();
    }
  }
  private refill() {
    const now = Date.now();
    this.tokens = Math.min(this.rate, this.tokens + (now - this.last) / 1000 * this.rate);
    this.last = now;
  }
}
