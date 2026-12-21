import { useState } from 'react';
import { ArrowRight, Check, Copy, Terminal, X } from 'lucide-react';
import type { ProviderStatus } from '../../core/types';

interface ProviderOnboardingProps {
  mode: 'picker' | 'setup';
  providers: ProviderStatus[];
  activeProviderId: string;
  onSelectProvider: (providerId: string) => void;
  onClose?: () => void;
}

/**
 * Minimal, trademark-safe monochrome geometric glyphs for each harness.
 */
function HarnessGlyph({ id }: { id: string }) {
  if (id === 'claude') {
    // 6-ray geometric asterisk / spark
    return (
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
        <path d="M12 3v18M4.2 7.5l15.6 9M19.8 7.5l-15.6 9" />
      </svg>
    );
  }
  if (id === 'codex') {
    // Minimal terminal prompt chevron + bar
    return (
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <rect x="3" y="4" width="18" height="16" rx="4" />
        <path d="M8 9.5l3 2.5-3 2.5M13 14.5h3.5" />
      </svg>
    );
  }
  // Antigravity: geometric prism / facet
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <polygon points="12 2.5 20 8.5 17 20.5 7 20.5 4 8.5" />
      <path d="M12 2.5v18M4 8.5h16" opacity="0.45" />
    </svg>
  );
}

const HARNESS_TAGLINES: Record<string, string> = {
  claude: 'Anthropic CLI agent via ACP',
  codex: 'OpenAI Codex CLI via ACP',
  agy: 'Google Antigravity local ACP',
};

function CopyCmd({ command }: { command: string }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = () => {
    void navigator.clipboard?.writeText(command).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    });
  };

  return (
    <div className="dt-onb-cmd">
      <Terminal size={12} className="dt-onb-cmd-icon" aria-hidden="true" />
      <code className="dt-onb-cmd-code">{command}</code>
      <button
        type="button"
        className="dt-onb-copy-btn"
        onClick={handleCopy}
        aria-label={`Copy ${command}`}
        title="Copy command"
      >
        {copied ? <Check size={12} /> : <Copy size={12} />}
      </button>
    </div>
  );
}

export function ProviderOnboarding({
  mode,
  providers,
  activeProviderId,
  onSelectProvider,
  onClose,
}: ProviderOnboardingProps) {
  const [selectedInstallId, setSelectedInstallId] = useState<string | null>(null);
  const selectable = providers.filter((p) => p.id !== 'mock');
  const list = selectable.length > 0 ? selectable : providers;

  // ── First-run large harness chooser ──
  if (mode === 'picker') {
    return (
      <section className="dt-picker-stage" aria-label="Choose your AI harness">
        <div className="dt-picker-head">
          <h1 className="dt-picker-title">Choose your harness</h1>
          <p className="dt-picker-sub">
            Pick the local CLI agent to power Vibecools.
            <br />
            You can switch anytime.
          </p>
        </div>

        <div className="dt-picker-grid">
          {list.map((p) => (
            <button
              key={p.id}
              type="button"
              className="dt-picker-card"
              data-health={p.health}
              onClick={() => onSelectProvider(p.id)}
            >
              <span className="dt-picker-glyph">
                <HarnessGlyph id={p.id} />
              </span>
              <span className="dt-picker-body">
                <span className="dt-picker-row">
                  <span className="dt-picker-name">{p.name}</span>
                  <span className="dt-picker-badge" data-health={p.health}>
                    <span className="dt-prov-dot" data-health={p.health} aria-hidden="true" />
                    <span>
                      {p.health === 'ready'
                        ? 'Ready'
                        : p.health === 'not_logged_in'
                          ? 'Sign in'
                          : 'Install'}
                    </span>
                  </span>
                </span>
                <span className="dt-picker-desc">
                  {p.health === 'ready' && p.accountLabel
                    ? p.accountLabel
                    : HARNESS_TAGLINES[p.id] || p.subtitle}
                </span>
              </span>
              <ArrowRight size={14} className="dt-picker-arrow" aria-hidden="true" />
            </button>
          ))}
        </div>
      </section>
    );
  }

  // ── Focused install / sign-in setup card for a specific harness ──
  const selected =
    list.find((p) => p.id === activeProviderId) ??
    list.find((p) => p.health !== 'ready') ??
    list[0];
  const readyAlternative = list.find((p) => p.health === 'ready' && p.id !== selected?.id);

  if (!selected) return null;

  const isInstalled = selected.installed;
  const isLoggedIn = selected.loggedIn;

  const heading = isInstalled ? `Sign in to ${selected.name}` : `Install ${selected.name}`;
  const subtitle = isInstalled
    ? `Run this in your terminal to connect ${selected.name}.`
    : `${selected.name} CLI isn’t installed on this machine yet.`;

  const installOptions =
    selected.installOptions && selected.installOptions.length > 0
      ? selected.installOptions
      : selected.installCommand
        ? [{ id: 'default', label: 'CLI', command: selected.installCommand }]
        : [];
  const activeInstall =
    installOptions.find((o) => o.id === selectedInstallId) ?? installOptions[0] ?? null;

  return (
    <section className="dt-onb-card" aria-label="Harness setup">
      <div className="dt-onb-head">
        <div>
          <h2 className="dt-onb-title">{heading}</h2>
          <p className="dt-onb-sub">{subtitle}</p>
        </div>
        {onClose && (
          <button
            type="button"
            className="dt-onb-close"
            onClick={onClose}
            aria-label="Close setup"
            title={readyAlternative ? `Back to ${readyAlternative.name}` : 'Back'}
          >
            <X size={14} />
          </button>
        )}
      </div>

      {/* If CLI is already installed and only login is needed, keep it to a single clean command */}
      {isInstalled && !isLoggedIn ? (
        <div className="dt-onb-single">
          {selected.loginCommand && <CopyCmd command={selected.loginCommand} />}
        </div>
      ) : (
        <ol className="dt-onb-steps">
          <li className="dt-onb-step" data-done={isInstalled}>
            <div className="dt-onb-step-head">
              <span className="dt-onb-step-num" aria-hidden="true">
                {isInstalled ? <Check size={11} /> : '1'}
              </span>
              <span className="dt-onb-step-title">Install CLI</span>
              {!isInstalled && installOptions.length > 1 && (
                <div className="dt-onb-install-pills" role="tablist" aria-label="Install method">
                  {installOptions.map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      role="tab"
                      aria-selected={opt.id === activeInstall?.id}
                      className="dt-onb-install-pill"
                      data-active={opt.id === activeInstall?.id}
                      onClick={() => setSelectedInstallId(opt.id)}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              )}
            </div>
            {!isInstalled && activeInstall && <CopyCmd command={activeInstall.command} />}
          </li>

          <li className="dt-onb-step" data-done={isLoggedIn}>
            <div className="dt-onb-step-head">
              <span className="dt-onb-step-num" aria-hidden="true">
                {isLoggedIn ? <Check size={11} /> : '2'}
              </span>
              <span className="dt-onb-step-title">Sign in</span>
            </div>
            {!isLoggedIn && selected.loginCommand && <CopyCmd command={selected.loginCommand} />}
          </li>
        </ol>
      )}

      <div className="dt-onb-waiting" role="status" aria-live="polite">
        <span className="dt-onb-pulse" aria-hidden="true" />
        <span>{isInstalled ? 'Waiting for sign-in…' : 'Waiting for setup…'}</span>
      </div>
    </section>
  );
}
