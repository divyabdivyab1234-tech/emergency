const createRateLimiter = ({
  windowMs = 60 * 1000,
  maxRequests = 30,
  message = "Too many requests. Please try again shortly."
} = {}) => {
  const buckets = new Map();

  return (req, res, next) => {
    const key = `${req.ip || req.socket?.remoteAddress || "unknown"}:${req.baseUrl}${req.path}`;
    const now = Date.now();
    const existing = buckets.get(key);

    if (!existing || now - existing.windowStart >= windowMs) {
      if (buckets.size > 5000) {
        buckets.clear();
      }
      buckets.set(key, { windowStart: now, count: 1 });
      next();
      return;
    }

    existing.count += 1;
    if (existing.count > maxRequests) {
      const retryAfterSeconds = Math.ceil((existing.windowStart + windowMs - now) / 1000);
      res.set("Retry-After", String(Math.max(1, retryAfterSeconds)));
      return res.status(429).json({
        success: false,
        message
      });
    }

    next();
  };
};

module.exports = { createRateLimiter };
