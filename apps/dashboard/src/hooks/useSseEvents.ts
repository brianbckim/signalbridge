import { useEffect, useState } from "react";
import { API_BASE } from "../api/client";

export function useSseEvents(messageId?: string) {
  const [events, setEvents] = useState<unknown[]>([]);
  useEffect(() => {
    if (!messageId) return;
    const source = new EventSource(`${API_BASE}/v1/messages/${messageId}/events/stream`, { withCredentials: true });
    source.onmessage = (event) => {
      setEvents((current) => [...current, JSON.parse(event.data)]);
    };
    source.addEventListener("notification.delivered", (event) => {
      setEvents((current) => [...current, JSON.parse((event as MessageEvent).data)]);
    });
    source.addEventListener("notification.retry_scheduled", (event) => {
      setEvents((current) => [...current, JSON.parse((event as MessageEvent).data)]);
    });
    return () => source.close();
  }, [messageId]);
  return events;
}
