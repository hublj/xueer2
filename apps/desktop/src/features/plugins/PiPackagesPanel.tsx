import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { PiPackageInfo, PiPackageListResult } from "@xueer/shared";
import { Button, SettingsToggle, cx } from "../../components/ui";
import { IconCircleAlert, IconPlug, IconTrash } from "../../components/icons";
import { api } from "../../lib/api";

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Pi npm packages (ADR 0356): installed, listed and removed through Pi's own
 * package manager in Xueer's agent directory. Sits beside the Xueer plugin
 * list; the two systems coexist and do not share state.
 */
export function PiPackagesPanel() {
  const { t } = useTranslation();
  const [data, setData] = useState<PiPackageListResult>({
    agentDir: "",
    packages: [],
    failures: [],
  });
  const [loading, setLoading] = useState(true);
  const [source, setSource] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const mounted = useRef(true);

  const refresh = useCallback(async () => {
    try {
      const result = await api.listPiPackages();
      if (mounted.current) setData(result);
    } catch (err) {
      if (mounted.current) setError(errorText(err));
    } finally {
      if (mounted.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    mounted.current = true;
    void refresh();
    return () => {
      mounted.current = false;
    };
  }, [refresh]);

  useEffect(() => {
    // The agent installs and removes Pi plugins through its own tools; the
    // main process announces those changes on the pluginChanged channel.
    return api.onPluginChanged((event) => {
      if (event.reason === "piPackages") void refresh();
    });
  }, [refresh]);

  async function install() {
    const trimmed = source.trim();
    if (!trimmed || busy) return;
    setBusy("install");
    setError(null);
    try {
      const result = await api.installPiPackage(trimmed);
      if (!mounted.current) return;
      setData(result);
      setSource("");
    } catch (err) {
      if (mounted.current) setError(errorText(err));
    } finally {
      if (mounted.current) setBusy(null);
    }
  }

  async function remove(pkg: PiPackageInfo) {
    if (busy) return;
    setBusy(pkg.source);
    setError(null);
    try {
      const result = await api.removePiPackage(pkg.source);
      if (mounted.current) setData(result);
    } catch (err) {
      if (mounted.current) setError(errorText(err));
    } finally {
      if (mounted.current) setBusy(null);
    }
  }

  async function toggleEnabled(pkg: PiPackageInfo) {
    if (busy) return;
    setBusy(`toggle:${pkg.source}`);
    setError(null);
    try {
      const result = await api.setPiPackageEnabled(pkg.source, !pkg.enabled);
      if (mounted.current) setData(result);
    } catch (err) {
      if (mounted.current) setError(errorText(err));
    } finally {
      if (mounted.current) setBusy(null);
    }
  }

  return (
    <section className="plugins-group plugins-pi" aria-label={t("plugins.piPackagesTitle")}>
      <header className="plugins-group-head">
        <h2 className="plugins-group-label">{t("plugins.piPackagesTitle")}</h2>
        <span className="plugins-group-count">{data.packages.length}</span>
      </header>
      <p className="plugins-pi-hint">
        {t("plugins.piPackagesHint", { path: data.agentDir || "~/.xueer/agent" })}
      </p>
      <form
        className="plugins-pi-form"
        onSubmit={(event) => {
          event.preventDefault();
          void install();
        }}
      >
        <input
          className="plugins-pi-input"
          type="text"
          value={source}
          onChange={(event) => setSource(event.target.value)}
          placeholder={t("plugins.piPackagesPlaceholder")}
          aria-label={t("plugins.piPackagesPlaceholder")}
          disabled={busy !== null}
          spellCheck={false}
          autoComplete="off"
        />
        <Button
          type="submit"
          variant="primary"
          size="sm"
          disabled={busy !== null || source.trim().length === 0}
        >
          {busy === "install" ? t("plugins.piPackagesInstalling") : t("plugins.piPackagesInstall")}
        </Button>
      </form>
      {error ? (
        <p className="plugins-pi-error" role="alert">
          <IconCircleAlert size={13} />
          <span>{error}</span>
        </p>
      ) : null}
      {loading ? null : data.packages.length === 0 ? (
        <p className="plugins-pi-empty">{t("plugins.piPackagesEmpty")}</p>
      ) : (
        <div className="plugins-list" role="list" aria-label={t("plugins.piPackagesTitle")}>
          {data.packages.map((pkg) => {
            const removing = busy === pkg.source;
            return (
              <article
                key={pkg.source}
                role="listitem"
                className={cx(
                  "plugins-row",
                  "plugins-pi-row",
                  !pkg.enabled && "off",
                  !pkg.installed && "broken",
                )}
              >
                <div className="plugins-row-head">
                  <span className="plugins-glyph" aria-hidden>
                    {pkg.installed ? <IconPlug size={15} /> : <IconCircleAlert size={15} />}
                  </span>
                  <div className="plugins-row-title">
                    <span className="plugins-row-name">{pkg.name}</span>
                    {pkg.version ? <span className="plugins-tag">v{pkg.version}</span> : null}
                  </div>
                </div>
                <div className="plugins-row-copy">
                  <div className="plugins-row-meta">
                    <span className="plugins-row-id">{pkg.source}</span>
                    <span className="plugins-dot" aria-hidden>
                      ·
                    </span>
                    <span>
                      {pkg.installed
                        ? pkg.enabled
                          ? t("plugins.piPackagesExtensions", { n: pkg.extensions })
                          : t("plugins.piPackagesDisabled")
                        : t("plugins.piPackagesNotInstalled")}
                    </span>
                  </div>
                </div>
                <div className="plugins-row-controls">
                  <div className="plugins-pi-switch">
                    <span
                      className={cx(
                        "plugins-pi-switch-state",
                        pkg.enabled && "is-on",
                        !pkg.installed && "is-broken",
                      )}
                    >
                      {!pkg.installed
                        ? t("plugins.piPackagesNotInstalled")
                        : pkg.enabled
                          ? t("plugins.piPackagesEnabled")
                          : t("plugins.piPackagesDisabled")}
                    </span>
                    <SettingsToggle
                      checked={pkg.enabled}
                      busy={busy === `toggle:${pkg.source}`}
                      disabled={busy !== null || !pkg.installed}
                      label={`${pkg.enabled ? t("plugins.disable") : t("plugins.enable")} ${pkg.name}`}
                      onChange={() => void toggleEnabled(pkg)}
                    />
                  </div>
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={busy !== null}
                    onClick={() => void remove(pkg)}
                  >
                    <IconTrash size={13} />
                    {removing ? t("plugins.piPackagesRemoving") : t("plugins.piPackagesRemove")}
                  </Button>
                </div>
              </article>
            );
          })}
        </div>
      )}
      {data.failures.map((failure) => (
        <p key={`${failure.source}:${failure.message}`} className="plugins-pi-error" role="alert">
          <IconCircleAlert size={13} />
          <span>
            {failure.source ? `${failure.source}: ` : ""}
            {failure.message}
          </span>
        </p>
      ))}
    </section>
  );
}