import { getTaboolaClick } from "../../utils/taboola";
import { useState, useEffect, useRef } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import apiClient from '../../api/apiClient';
import { getAttribution, trackEvent, trackSignupConversion } from '../../utils/track';
import { localePrefixFromPath, withLocalePrefix } from '../../i18n/funnelLocale';
import './Auth.css';

const ROLE_OPTIONS = [
  { value: 'user', labelKey: 'auth.roleUser' },
  { value: 'agent', labelKey: 'auth.roleAgent' },
  { value: 'owner', labelKey: 'auth.roleOwner' },
  { value: 'va_uploader', labelKey: 'auth.roleVaUploader' },
];

export default function SignUp() {
  const { t, i18n } = useTranslation();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState('user');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  // Funnel: the visitor reached / opened the registration form.
  useEffect(() => {
    trackEvent('sign_up_started', { source: 'marketplace' });
  }, []);

  // signup_started: first interaction with the form (focus or typing), once per
  // page view. sign_up_started above is kept for the existing configuration.
  const signupStartedRef = useRef(false);
  const onFirstInteraction = () => {
    if (signupStartedRef.current) return;
    signupStartedRef.current = true;
    trackEvent('signup_started', {
      source: 'marketplace',
      language: (i18n.language || 'en').slice(0, 2).toLowerCase(),
    });
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setLoading(true);

    try {
      // Send the current UI language so the backend stores it for localized
      // lifecycle emails (welcome / abandoned-signup). Only en/es/pt are valid;
      // anything else is dropped and the backend defaults to English.
      const lang = (i18n.language || 'en').slice(0, 2).toLowerCase();
      const language = ['en', 'es', 'pt'].includes(lang) ? lang : 'en';
      // Where this visitor originally came from, so an account created here
      // carries the same acquisition source as one created on the trial form.
      const attribution = getAttribution();
      const firstTouch = attribution.firstTouch || null;
      const lastTouch = attribution.lastTouch || null;
      let res;
      try {
        res = await apiClient.request('/auth/signup', {
          method: 'POST',
          body: JSON.stringify({ email, password, role, language, firstTouch, lastTouch, taboolaClickId: getTaboolaClick(), originalPlatform: 'CRM', originalSourceUrl: window.location.href }),
        });
      } catch (err) {
        // Resilience: an older backend that predates the `language` or
        // `firstTouch` fields rejects unknown properties with a 400. Step back
        // one field at a time so signup can never break while the backend is
        // being updated; only the extra detail is lost. Any other error is real.
        if (err && err.status === 400) {
          try {
            res = await apiClient.request('/auth/signup', {
              method: 'POST',
              body: JSON.stringify({ email, password, role, language, originalPlatform: 'CRM', originalSourceUrl: window.location.href }),
            });
          } catch (err2) {
            if (err2 && err2.status === 400) {
              res = await apiClient.request('/auth/signup', {
                method: 'POST',
                body: JSON.stringify({ email, password, role, originalPlatform: 'CRM', originalSourceUrl: window.location.href }),
              });
            } else {
              throw err2;
            }
          }
        } else {
          throw err;
        }
      }

      if (res.accessToken) {
        apiClient.setTokens(res.accessToken, res.refreshToken);
        localStorage.setItem('listo_user', JSON.stringify(res.user));
        // Funnel: account successfully created via the marketplace signup form.
        trackEvent('sign_up_completed');
        trackEvent('signup_completed', { source: 'marketplace', language });
        // NEW FLOW: send new signups to plan selection ($0 / $7 / $14 / $21)
        // BEFORE the CRM — not straight into the dashboard. Google Ads sign-up
        // conversion fires first; the hard-navigate waits for the beacon so the
        // page unload does not cancel it (which made Ads report "wasn't detected").
        trackSignupConversion({
          onSent: () => {
            // Stay in the visitor's language: /es/sign-up -> /es/pricing.
            window.location.href = withLocalePrefix(
              localePrefixFromPath(window.location.pathname),
              '/pricing',
            );
          },
        });
        return;
      } else {
        setError(t('auth.signupNoToken'));
      }
    } catch (err) {
      setError(err.message || t('auth.signupFailed'));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="auth-page">
      <div className="auth-card">
        <div className="auth-badge">{t('auth.badge')}</div>
        <h1 className="auth-title">{t('auth.title')}</h1>
        <p className="auth-subtitle">{t('auth.subtitle')}</p>

        {error && <div className="auth-error">{error}</div>}

        <form
          onSubmit={handleSubmit}
          className="auth-form"
          onFocus={onFirstInteraction}
          onInput={onFirstInteraction}
        >
          <div className="auth-field">
            <label htmlFor="email">{t('auth.emailLabel')}</label>
            <input
              id="email"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder={t('auth.emailPlaceholder')}
              required
              disabled={loading}
            />
          </div>

          <div className="auth-field">
            <label htmlFor="password">{t('auth.passwordLabel')}</label>
            <input
              id="password"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder={t('auth.passwordPlaceholder')}
              required
              minLength={6}
              disabled={loading}
            />
          </div>

          <div className="auth-field">
            <label htmlFor="role">{t('auth.roleLabel')}</label>
            <select
              id="role"
              value={role}
              onChange={(e) => setRole(e.target.value)}
              disabled={loading}
            >
              {ROLE_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>{t(o.labelKey)}</option>
              ))}
            </select>
          </div>

          <button type="submit" className="auth-submit" disabled={loading}>
            {loading ? t('auth.creatingAccount') : t('auth.signUp')}
          </button>
        </form>

        <p className="auth-footer" style={{ marginTop: '20px' }}>
          {t('auth.alreadyHaveAccount')} <Link to="/sign-in">{t('auth.signIn')}</Link>
        </p>
      </div>
    </div>
  );
}
