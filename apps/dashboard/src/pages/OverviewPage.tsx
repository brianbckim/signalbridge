import { useQuery } from "@tanstack/react-query";
import { apiFetch } from "../api/client";
import { EmptyState, Metric, PageHeader, StatusBadge, shortenValue } from "../components/Ui";

type Summary = {
  total: number;
  delivered: number;
  failed: number;
  suppressed: number;
  retry_scheduled: number;
  dead_lettered: number;
  webhook_failures: number;
  success_rate: number;
};

export default function OverviewPage() {
  const summary = useQuery({ queryKey: ["usage-summary"], queryFn: () => apiFetch<Summary>("/v1/usage/summary") });
  const messages = useQuery({ queryKey: ["recent-messages"], queryFn: () => apiFetch<{ data: any[] }>("/v1/messages?limit=8") });
  return (
    <section className="page" data-testid="overview-page">
      <PageHeader title="Overview" />
      <div className="metricsGrid" data-testid="overview-metrics">
        <Metric label="Total" value={summary.data?.total ?? 0} />
        <Metric label="Delivered" value={summary.data?.delivered ?? 0} tone="good" />
        <Metric label="Failed" value={summary.data?.failed ?? 0} tone="bad" />
        <Metric label="Suppressed" value={summary.data?.suppressed ?? 0} />
        <Metric label="Retrying" value={summary.data?.retry_scheduled ?? 0} tone="warn" />
        <Metric label="DLQ" value={summary.data?.dead_lettered ?? 0} tone="bad" />
        <Metric label="Webhook Issues" value={summary.data?.webhook_failures ?? 0} tone="warn" />
        <Metric label="Success Rate" value={`${Math.round((summary.data?.success_rate ?? 0) * 100)}%`} tone="good" />
      </div>
      <h2>Recent Activity</h2>
      {!messages.data?.data.length ? (
        <EmptyState text="No messages yet" />
      ) : (
        <table data-testid="recent-activity-table">
          <thead>
            <tr><th>Message</th><th>Recipient</th><th>Status</th><th>Attempts</th><th>Created</th></tr>
          </thead>
          <tbody>
            {messages.data.data.map((message) => (
              <tr key={message.id}>
                <td><span className="shortLink" title={message.id} aria-label={message.id}>{shortenValue(message.id, 28)}</span></td>
                <td>{message.recipient}</td>
                <td><StatusBadge status={message.status} /></td>
                <td>{message.attempt_count}</td>
                <td>{new Date(message.created_at).toLocaleString()}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
