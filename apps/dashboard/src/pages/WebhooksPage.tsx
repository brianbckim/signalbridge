import { FormEvent, useState } from "react";
import { Play, RotateCw, Save, Trash2 } from "lucide-react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { apiFetch } from "../api/client";
import {
  ErrorMessage,
  PageHeader,
  ShortValue,
  StatusBadge,
} from "../components/Ui";

export default function WebhooksPage() {
  const queryClient = useQueryClient();
  const [url, setUrl] = useState("");
  const [secret, setSecret] = useState("");
  const [error, setError] = useState<string | null>(null);
  const endpoints = useQuery({
    queryKey: ["webhooks"],
    queryFn: () => apiFetch<{ data: any[] }>("/v1/webhook-endpoints"),
  });
  const deliveries = useQuery({
    queryKey: ["webhook-deliveries"],
    queryFn: () => apiFetch<{ data: any[] }>("/v1/webhook-deliveries?limit=25"),
  });
  async function submit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    try {
      const created = await apiFetch<any>("/v1/webhook-endpoints", {
        method: "POST",
        body: JSON.stringify({
          url,
          subscribed_events: [
            "notification.sent",
            "notification.delivered",
            "notification.failed",
            "notification.dead_lettered",
          ],
        }),
      });
      setSecret(created.secret);
      setUrl("");
      queryClient.invalidateQueries({ queryKey: ["webhooks"] });
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    }
  }
  async function runAction(action: () => Promise<unknown>, queries: string[]) {
    setError(null);
    try {
      await action();
      for (const queryKey of queries)
        queryClient.invalidateQueries({ queryKey: [queryKey] });
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    }
  }
  return (
    <section className="page" data-testid="webhooks-page">
      <PageHeader title="Webhooks" />
      <form className="inlineForm compact" onSubmit={submit}>
        <input
          placeholder="https://example.com/webhooks/signalbridge"
          value={url}
          onChange={(event) => setUrl(event.target.value)}
        />
        <button title="Create webhook endpoint">
          <Save size={16} />
          Create
        </button>
      </form>
      <ErrorMessage error={error} />
      {secret && (
        <div className="secretOnce">
          <strong>Webhook secret</strong>
          <code>{secret}</code>
        </div>
      )}
      <h2>Endpoints</h2>
      <table data-testid="webhook-endpoints-table">
        <thead>
          <tr>
            <th>URL</th>
            <th>Status</th>
            <th>Secret</th>
            <th>Events</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          {endpoints.data?.data.map((endpoint) => {
            const active = endpoint.status === "active";
            return (
              <tr key={endpoint.id}>
                <td>{endpoint.url}</td>
                <td>
                  <StatusBadge status={endpoint.status} />
                </td>
                <td>••••{endpoint.secret_last_four}</td>
                <td>{endpoint.subscribed_events.join(", ")}</td>
                <td className="actions">
                  <button
                    className="iconButton"
                    title={active ? "Send test" : "Endpoint disabled"}
                    disabled={!active}
                    onClick={() =>
                      void runAction(
                        () =>
                          apiFetch(
                            `/v1/webhook-endpoints/${endpoint.id}/test`,
                            {
                              method: "POST",
                              body: "{}",
                            },
                          ),
                        ["webhook-deliveries"],
                      )
                    }
                  >
                    <Play size={16} />
                  </button>
                  <button
                    className="iconButton danger"
                    title={active ? "Disable" : "Already disabled"}
                    disabled={!active}
                    onClick={() =>
                      void runAction(
                        () =>
                          apiFetch(`/v1/webhook-endpoints/${endpoint.id}`, {
                            method: "DELETE",
                          }),
                        ["webhooks"],
                      )
                    }
                  >
                    <Trash2 size={16} />
                  </button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <h2>Recent Deliveries</h2>
      <table data-testid="webhook-deliveries-table">
        <thead>
          <tr>
            <th>Delivery</th>
            <th>Event</th>
            <th>Status</th>
            <th>Attempts</th>
            <th>Error</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          {deliveries.data?.data.map((delivery) => {
            const replayable =
              (delivery.status === "failed" ||
                delivery.status === "retry_scheduled") &&
              delivery.endpoint_status === "active";
            const replayTitle =
              delivery.endpoint_status !== "active"
                ? "Endpoint disabled"
                : replayable
                  ? "Replay"
                  : "Replay unavailable";
            return (
              <tr key={delivery.id}>
                <td>
                  <ShortValue value={delivery.id} max={28} />
                </td>
                <td>{delivery.event_type}</td>
                <td>
                  <StatusBadge status={delivery.status} />
                </td>
                <td>{delivery.attempt_count}</td>
                <td>{delivery.last_error ?? "-"}</td>
                <td>
                  <button
                    className="iconButton"
                    title={replayTitle}
                    disabled={!replayable}
                    onClick={() =>
                      void runAction(
                        () =>
                          apiFetch(
                            `/v1/webhook-deliveries/${delivery.id}/replay`,
                            { method: "POST", body: "{}" },
                          ),
                        ["webhook-deliveries"],
                      )
                    }
                  >
                    <RotateCw size={16} />
                  </button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </section>
  );
}
