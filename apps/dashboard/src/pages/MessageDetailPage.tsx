import { useParams } from "react-router-dom";
import { RefreshCw, XCircle } from "lucide-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiFetch } from "../api/client";
import { PageHeader, ShortValue, StatusBadge, shortenValue } from "../components/Ui";
import { useSseEvents } from "../hooks/useSseEvents";

export default function MessageDetailPage() {
  const { id } = useParams();
  const queryClient = useQueryClient();
  const liveEvents = useSseEvents(id);
  const query = useQuery({
    queryKey: ["message", id, liveEvents.length],
    enabled: Boolean(id),
    queryFn: () => apiFetch<any>(`/v1/messages/${id}`)
  });
  const cancel = useMutation({
    mutationFn: () => apiFetch(`/v1/messages/${id}/cancel`, { method: "POST", body: "{}" }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["message", id] })
  });
  const message = query.data;
  return (
    <section className="page" data-testid="message-detail-page">
      <PageHeader title="Message Detail">
        <button className="iconButton" title="Refresh" onClick={() => void query.refetch()}><RefreshCw size={18} /></button>
        {message?.status === "queued" && (
          <button className="iconButton danger" title="Cancel" onClick={() => cancel.mutate()}><XCircle size={18} /></button>
        )}
      </PageHeader>
      {message && (
        <>
          <div className="detailGrid" data-testid="message-detail-summary">
            <div><span>Status</span><strong><StatusBadge status={message.status} /></strong></div>
            <div><span>Recipient</span><strong>{message.recipient}</strong></div>
            <div><span>Template</span><strong><ShortValue value={message.template_id} max={24} /></strong></div>
            <div><span>Provider</span><strong><ShortValue value={message.provider_message_id} max={24} /></strong></div>
            <div><span>Attempts</span><strong>{message.attempt_count}</strong></div>
            <div><span>Idempotency</span><strong><ShortValue value={message.idempotency?.key} max={24} /></strong></div>
          </div>
          <h2>Template Snapshot</h2>
          <div className="codeBlock"><strong>{message.rendered_subject}</strong><pre>{message.rendered_body}</pre></div>
          <h2>Metadata</h2>
          <pre className="codeBlock">{formatJson(message.metadata)}</pre>
          <h2>Event Timeline</h2>
          <table data-testid="event-timeline-table">
            <thead><tr><th>Seq</th><th>Type</th><th>Payload</th><th>Time</th></tr></thead>
            <tbody>
              {message.events.map((event: any) => {
                const fullPayload = formatJson(event.payload_json);
                const displayPayload = formatJson(shortenJsonIds(event.payload_json));
                return (
                  <tr key={event.id}>
                    <td>{event.sequence}</td>
                    <td>{event.type}</td>
                    <td><pre className="jsonCell" title={fullPayload}>{displayPayload}</pre></td>
                    <td>{new Date(event.created_at).toLocaleString()}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <h2>Delivery Attempts</h2>
          <table data-testid="delivery-attempts-table">
            <thead><tr><th>#</th><th>Status</th><th>Error</th><th>Next Retry</th></tr></thead>
            <tbody>
              {message.delivery_attempts.map((attempt: any) => (
                <tr key={attempt.id}>
                  <td>{attempt.attempt_number}</td>
                  <td>{attempt.status}</td>
                  <td className="wrapCell">{attempt.error_message ?? "-"}</td>
                  <td className="wrapCell">{attempt.next_retry_at ?? "-"}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <h2>Webhook Deliveries</h2>
          <table data-testid="message-webhook-deliveries-table">
            <thead><tr><th>Delivery</th><th>Endpoint</th><th>Status</th><th>Attempts</th><th>Error</th></tr></thead>
            <tbody>
              {message.webhook_deliveries.map((delivery: any) => (
                <tr key={delivery.id}>
                  <td><ShortValue value={delivery.id} max={24} /></td>
                  <td className="wrapCell">{delivery.endpoint_url}</td>
                  <td>{delivery.status}</td>
                  <td>{delivery.attempt_count}</td>
                  <td className="wrapCell">{delivery.last_error ?? "-"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </section>
  );
}

function formatJson(value: unknown) {
  return JSON.stringify(value ?? {}, null, 2);
}

function shortenJsonIds(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(shortenJsonIds);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>).map(([key, childValue]) => [
      key,
      typeof childValue === "string" && shouldShortenJsonValue(key, childValue)
        ? shortenValue(childValue, 30)
        : shortenJsonIds(childValue)
    ])
  );
}

function shouldShortenJsonValue(key: string, value: string) {
  return value.length > 30 && /(^id$|_id$|message_id|request_id|provider_event_id|provider_message_id)/i.test(key);
}
