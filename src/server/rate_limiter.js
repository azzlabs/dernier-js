// Minimal in-memory fixed-window rate limiter
class RateLimiter {
    constructor(max_hits, window_ms) {
        this.max_hits = max_hits;
        this.window_ms = window_ms;
        this.hits = new Map();

        // Periodically drop expired entries so the map can't grow without bounds
        const timer = setInterval(() => {
            const now = Date.now();
            this.hits.forEach((entry, key) => {
                if (entry.reset_at <= now) this.hits.delete(key);
            });
        }, window_ms);
        if (timer.unref) timer.unref();
    }

    // Registers a hit for the given key, returns false when the limit is exceeded
    hit(key) {
        const now = Date.now();
        var entry = this.hits.get(key);

        if (!entry || entry.reset_at <= now) {
            entry = { count: 0, reset_at: now + this.window_ms };
            this.hits.set(key, entry);
        }
        entry.count++;
        return entry.count <= this.max_hits;
    }
}

module.exports = RateLimiter;
