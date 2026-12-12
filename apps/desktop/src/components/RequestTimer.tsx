import { useEffect, useState } from "react";

// Mirrors the per-request budgets in diffkin-explanation. Only the backend enforces them.
export function RequestTimer({ questions = 0 }: { questions?: number }) {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    const start = performance.now();
    const interval = window.setInterval(() => {
      setSeconds(Math.floor((performance.now() - start) / 1000));
    }, 1000);
    return () => window.clearInterval(interval);
  }, []);
  return (
    <span role="timer" aria-live="off">
      已等待 {seconds} 秒 · 请求时限 {120 + questions * 20} 秒
    </span>
  );
}
