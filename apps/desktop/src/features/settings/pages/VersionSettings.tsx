/**
 * Version destination: one read-only self-check of what this install actually
 * runs — app version, the bundled Pi kernel, host-core, and the live handshake
 * that proves both processes answer. Mirrors the kernel health check in
 * pi-rig, scoped to Xueer's own embedded kernel rather than external CLIs.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { KernelHealthReport } from "@xueer/shared";
import { api } from "../../../lib/api";
import { useAppStore } from "../../../stores/app-store";
import { Badge, Button } from "../../../components/ui";
import { SettingsCard, SettingsRow } from "../primitives";

const CHECK_COPY = {
  source: {
    title: "kernelHealth.checks.source",
    description: "kernelHealth.checkDescriptions.source",
  },
  version: {
    title: "kernelHealth.checks.version",
    description: "kernelHealth.checkDescriptions.version",
  },
  capabilities: {
    title: "kernelHealth.checks.capabilities",
    description: "kernelHealth.checkDescriptions.capabilities",
  },
  handshake: {
    title: "kernelHealth.checks.handshake",
    description: "kernelHealth.checkDescriptions.handshake",
  },
} as const;

export function VersionSettings() {
  const { t, i18n } = useTranslation();
  const version = useAppStore((s) => s.version);
  const [report, setReport] = useState<KernelHealthReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const requestRef = useRef(0);

  const refresh = useCallback(async () => {
    const id = ++requestRef.current;
    setLoading(true);
    setError(null);
    try {
      const next = await api.kernelHealth();
      if (requestRef.current === id) setReport(next);
    } catch (loadError) {
      if (requestRef.current === id) {
        setError(loadError instanceof Error ? loadError.message : String(loadError));
      }
    } finally {
      if (requestRef.current === id) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
    return () => {
      requestRef.current += 1;
    };
  }, [refresh]);

  const appVersion = report?.appVersion ?? version?.version ?? "";
  const kernelVersion = report?.kernel.version ?? "—";
  const hostVersion = report?.hostVersion ?? version?.hostVersion ?? "—";
  const protocolVersion = String(report?.protocolVersion ?? version?.protocolVersion ?? "—");
  const checkedTime = report
    ? new Date(report.checkedAt).toLocaleTimeString(i18n.language, {
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
      })
    : "";

  let statusBadge;
  if (report) {
    statusBadge = (
      <Badge tone={report.ok ? "success" : "error"}>
        {report.ok ? t("kernelHealth.statusOk") : t("kernelHealth.statusAttention")}
      </Badge>
    );
  } else if (loading) {
    statusBadge = <Badge tone="neutral">{t("kernelHealth.checking")}</Badge>;
  } else {
    statusBadge = <Badge tone="error">{t("kernelHealth.statusAttention")}</Badge>;
  }

  return (
    <div className="settings-stack">
      <div className="settings-about-hero">
        <div className="settings-about-hero-name">{version?.name || "雪儿"}</div>
        <div className="settings-about-hero-version">
          {t("settings.aboutVersion", { version: appVersion })}
        </div>
        <div className="settings-about-hero-meta">
          {t("kernelHealth.heroMeta", {
            kernel: kernelVersion,
            host: hostVersion,
            protocol: protocolVersion,
          })}
        </div>
        <div className="settings-version-status" aria-live="polite">
          {statusBadge}
        </div>
      </div>

      {error ? (
        <div className="kernel-health-error" role="alert">
          {t("kernelHealth.loadFailed", { message: error })}
        </div>
      ) : null}

      <SettingsCard
        title={t("kernelHealth.checksTitle")}
        caption={
          report
            ? t("kernelHealth.checkedAt", { time: checkedTime })
            : t("kernelHealth.checksCaption")
        }
        action={
          <Button variant="secondary" onClick={() => void refresh()} disabled={loading}>
            {loading ? t("kernelHealth.checking") : t("kernelHealth.refresh")}
          </Button>
        }
      >
        {report ? (
          report.checks.map((check) => (
            <SettingsRow
              key={check.id}
              title={t(CHECK_COPY[check.id].title)}
              description={t(CHECK_COPY[check.id].description)}
              detail={check.detail}
            >
              <Badge tone={check.ok ? "success" : "error"}>
                {check.ok ? t("kernelHealth.pass") : t("kernelHealth.fail")}
              </Badge>
            </SettingsRow>
          ))
        ) : (
          <div className="settings-row">
            <div className="settings-row-copy">
              <div className="settings-row-title">{t("kernelHealth.checksTitle")}</div>
              <div className="settings-row-detail">
                {error ? t("kernelHealth.unavailable") : t("kernelHealth.checking")}
              </div>
            </div>
          </div>
        )}
      </SettingsCard>
    </div>
  );
}