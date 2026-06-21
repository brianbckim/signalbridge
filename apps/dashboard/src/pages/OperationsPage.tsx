import { RefreshCw } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { apiFetch } from "../api/client";
import { Metric, PageHeader, ShortValue } from "../components/Ui";

export default function OperationsPage() {
  const health = useQuery({ queryKey: ["health"], queryFn: () => apiFetch<any>("/v1/operations/health") });
  const queues = useQuery({ queryKey: ["queues"], queryFn: () => apiFetch<{ data: any[] }>("/v1/operations/queues") });
  const workers = useQuery({ queryKey: ["workers"], queryFn: () => apiFetch<{ data: any[] }>("/v1/operations/workers") });
  const dlq = useQuery({ queryKey: ["dlq"], queryFn: () => apiFetch<{ data: any[] }>("/v1/operations/dead-letters") });
  const refresh = () => {
    void health.refetch(); void queues.refetch(); void workers.refetch(); void dlq.refetch();
  };
  return (
    <section className="page" data-testid="operations-page">
      <PageHeader title="Operations">
        <button className="iconButton" title="Refresh" onClick={refresh}><RefreshCw size={18} /></button>
      </PageHeader>
      <div className="metricsGrid" data-testid="operations-metrics">
        <Metric label="DB" value={health.data?.db ?? "unknown"} />
        <Metric label="Redis" value={health.data?.redis ?? "unknown"} />
        <Metric label="Active Workers" value={workers.data?.data.length ?? 0} />
        <Metric label="Dead Letters" value={dlq.data?.data.length ?? 0} tone="bad" />
      </div>
      <h2>Queue / Outbox Activity</h2>
      <table data-testid="queues-table">
        <thead><tr><th>Queue</th><th>Metric</th><th>Count</th></tr></thead>
        <tbody>{queues.data?.data.map((row) => <tr key={`${row.queue_name}-${row.status}`}><td>{row.queue_name}</td><td>{queueMetricLabel(row.status)}</td><td>{row.count}</td></tr>)}</tbody>
      </table>
      <h2>Workers</h2>
      <table data-testid="workers-table">
        <thead><tr><th>Service</th><th>Instance</th><th>Last Seen</th><th>Metadata</th></tr></thead>
        <tbody>
          {workers.data?.data.map((worker) => (
            <tr key={worker.id}>
              <td>{worker.service_name}</td>
              <td><ShortValue value={worker.instance_id} max={20} /></td>
              <td>{new Date(worker.last_seen_at).toLocaleString()}</td>
              <td><pre className="jsonCell">{JSON.stringify(worker.metadata_json, null, 2)}</pre></td>
            </tr>
          ))}
        </tbody>
      </table>
      <h2>Dead Letters</h2>
      <table data-testid="dead-letters-table">
        <thead><tr><th>Message</th><th>Recipient</th><th>Reason</th><th>Attempts</th></tr></thead>
        <tbody>{dlq.data?.data.map((message) => <tr key={message.id}><td><ShortValue value={message.id} max={28} /></td><td>{message.recipient}</td><td>{message.status_reason}</td><td>{message.attempt_count}</td></tr>)}</tbody>
      </table>
    </section>
  );
}

function queueMetricLabel(status: string) {
  return status === "published" ? "Published outbox events" : status;
}
