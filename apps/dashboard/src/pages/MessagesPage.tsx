import { useState } from "react";
import { Link } from "react-router-dom";
import { RefreshCw } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { apiFetch } from "../api/client";
import { EmptyState, PageHeader, ShortValue, StatusBadge, shortenValue } from "../components/Ui";

export default function MessagesPage() {
  const [status, setStatus] = useState("");
  const query = useQuery({
    queryKey: ["messages", status],
    queryFn: () => apiFetch<{ data: any[] }>(`/v1/messages?limit=50${status ? `&status=${status}` : ""}`)
  });
  return (
    <section className="page" data-testid="messages-page">
      <PageHeader title="Messages">
        <select value={status} onChange={(event) => setStatus(event.target.value)}>
          <option value="">All statuses</option>
          {["queued", "sending", "sent", "delivered", "retry_scheduled", "failed", "suppressed", "dead_lettered", "canceled"].map((item) => (
            <option key={item} value={item}>{item}</option>
          ))}
        </select>
        <button className="iconButton" title="Refresh" onClick={() => void query.refetch()}><RefreshCw size={18} /></button>
      </PageHeader>
      {!query.data?.data.length ? (
        <EmptyState text="No matching messages" />
      ) : (
        <table data-testid="messages-table">
          <thead><tr><th>Message</th><th>Recipient</th><th>Status</th><th>Attempts</th><th>Provider</th><th>Created</th></tr></thead>
          <tbody>
            {query.data.data.map((message) => (
              <tr key={message.id}>
                <td>
                  <Link className="shortLink" to={`/messages/${message.id}`} title={message.id} aria-label={message.id}>
                    {shortenValue(message.id, 28)}
                  </Link>
                </td>
                <td>{message.recipient}</td>
                <td><StatusBadge status={message.status} /></td>
                <td>{message.attempt_count}</td>
                <td><ShortValue value={message.provider_message_id} max={28} /></td>
                <td>{new Date(message.created_at).toLocaleString()}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
