import { Fragment, useEffect, useState } from 'react';
import { BugIcon, SettingsIcon } from './components/Icons';
import { MaintenanceNotice } from './components/MaintenanceNotice';
import { SettingsModal } from './components/SettingsModal';
import type { PublicSettings } from './lib/api';
import { apiRequest } from './lib/client';
import { loadSettings, saveSettings } from './lib/settings';
import { safeHttpUrl } from './lib/validation';
import { formatTranslation, getTranslations } from './translations';

const DEFAULT_PUBLIC_SETTINGS: PublicSettings = {
  siteTitle: '',
  supportUrl: 'https://www.nms-agt.com/support',
};

/** The AGT site's footer links (UI-7), in the order of the other AGT apps. */
const FOOTER_LINKS = [
  ['home', 'https://www.nms-agt.com'],
  ['about', 'https://www.nms-agt.com/about-the-agt'],
  ['team', 'https://www.nms-agt.com/team'],
  ['contribute', 'https://www.nms-agt.com/contribute'],
  ['galacticArchives', 'https://www.nms-agt.com/agt-galactic-archives'],
  ['engage', 'https://www.nms-agt.com/engage'],
  ['agtNavi', 'https://www.nms-agt.com/agt-navi'],
  ['terms', 'https://www.nms-agt.com/terms'],
  ['support', 'https://www.nms-agt.com/support'],
  ['copyright', 'https://www.nms-agt.com/terms/copyright'],
] as const;

function App() {
  const [publicSettings, setPublicSettings] = useState<PublicSettings>(DEFAULT_PUBLIC_SETTINGS);
  const [settings, setSettings] = useState(loadSettings);
  const [showSettings, setShowSettings] = useState(false);
  const translations = getTranslations(settings.locale);
  const supportUrl = safeHttpUrl(publicSettings.supportUrl) ?? DEFAULT_PUBLIC_SETTINGS.supportUrl;

  useEffect(() => {
    // The page works without the server's settings: they only change the title and the support link.
    apiRequest<PublicSettings>('/api/settings/public').then(setPublicSettings, () => undefined);
  }, []);

  useEffect(() => {
    try {
      saveSettings(settings);
    } catch {
      // Storage may be full or turned off; the settings still apply to this page.
    }
  }, [settings]);

  useEffect(() => {
    const root = document.documentElement;
    root.style.fontSize = `${Number.parseFloat(settings.fontScale) * 100}%`;
    root.lang = settings.locale;
    document.title = publicSettings.siteTitle || translations.productName;
  }, [settings.fontScale, settings.locale, translations.productName, publicSettings.siteTitle]);

  return (
    <div className="app-shell">
      <a className="skip-link" href="#main-content">
        {translations.skipToContent}
      </a>

      <header className="site-header">
        <div className="header-content">
          <div className="brand-lockup">
            <img className="agt-emblem" src="/AgtOfficialLogo.webp" alt="" aria-hidden="true" />
            <div>
              <p className="brand-name">{translations.brandName}</p>
              <p className="product-name">{translations.productName}</p>
            </div>
          </div>

          <div className="header-actions">
            <a
              className="bug-link"
              href={supportUrl}
              target="_blank"
              rel="noopener noreferrer"
              aria-label={translations.contactSupport}
              title={translations.contactSupport}
            >
              <BugIcon className="bug-link-icon" />
            </a>
            <button
              className="settings-button"
              type="button"
              onClick={() => setShowSettings(true)}
              aria-label={translations.openSettings}
              aria-haspopup="dialog"
              aria-expanded={showSettings}
              aria-controls="settings-dialog"
              title={translations.settings}
            >
              <SettingsIcon className="settings-button-icon" />
            </button>
          </div>
        </div>
        <div className="header-divider" />
      </header>

      <MaintenanceNotice className="maintenance-notice" text={translations.maintenanceNotice} />

      <main id="main-content" className="main-content">
        <section className="intro" aria-labelledby="page-heading">
          <h1 id="page-heading">{translations.pageHeading}</h1>
          <p>{translations.pageIntro}</p>
        </section>

        <section className="state-panel scanner-panel" aria-labelledby="scanner-heading">
          <div>
            <p className="eyebrow">{translations.comingSoon}</p>
            <h2 id="scanner-heading">{translations.scannerHeading}</h2>
            <p>{translations.scannerComingSoon}</p>
            <p>{translations.privacyNote}</p>
          </div>
        </section>
      </main>

      <footer className="site-footer">
        <div className="footer-content">
          <nav className="footer-links" aria-label={translations.brandName}>
            {FOOTER_LINKS.map(([key, href], index) => (
              <Fragment key={key}>
                {index > 0 && <span className="footer-separator" aria-hidden="true">|</span>}
                <a href={href} target="_blank" rel="noopener noreferrer">{translations[key]}</a>
              </Fragment>
            ))}
          </nav>
          <p className="footer-licence">
            {translations.licenceNotice}{' '}
            <a href={__SOURCE_URL__} target="_blank" rel="noopener noreferrer">{translations.sourceCode}</a>
          </p>
          <p className="footer-copyright">
            {formatTranslation(translations.copyrightNotice, { year: new Date().getFullYear() })}
          </p>
        </div>
      </footer>

      {showSettings && (
        <SettingsModal settings={settings} onChange={setSettings} onClose={() => setShowSettings(false)} />
      )}
    </div>
  );
}

export default App;
