import { AlertCircle, ArrowRight, RefreshCw } from 'lucide-react';
import { useSettings } from '../hooks/useSettings';
import { translate } from '../services/i18n';
import type { AppUpdateState, DistributionKind } from '../services/updateService';

type UpdateCardProps = {
  state: AppUpdateState;
  distributionKind: DistributionKind;
  onAction: () => void;
  onIgnore?: () => void;
};

export function UpdateCard({ state, distributionKind, onAction, onIgnore }: UpdateCardProps) {
  const settings = useSettings();
  const t = (key: Parameters<typeof translate>[1]) => translate(settings.locale, key);
  if (state.phase === 'idle' || state.phase === 'checking' || state.phase === 'ignored') return null;

  const version = state.update?.version;
  const title = state.phase === 'available'
    ? t('updateCardAvailableTitle')
    : t('updateCardError');
  const detail = state.phase === 'error' ? state.message : version ? `v${version}` : '';
  const action = state.phase === 'error'
    ? t('updateCardRetry')
    : distributionKind === 'portable' ? t('updateCardPortableAction') : t('updateCardInstalledAction');

  return (
    <section className={`update-card update-card-${state.phase}`} role="status" aria-live="polite">
      <div className="update-card-icon" aria-hidden="true">
        {state.phase === 'error' ? <AlertCircle size={18} /> : <RefreshCw size={18} />}
      </div>
      <div className="update-card-copy">
        <strong>{title}</strong>
        {detail && <span title={detail}>{detail}</span>}
      </div>
      <div className="update-card-actions">
        <button type="button" className="update-card-action" onClick={onAction} aria-label={action}>
          <ArrowRight size={17} />
        </button>
        {state.phase === 'available' && onIgnore && (
          <button type="button" className="update-card-ignore" onClick={onIgnore}>
            {t('updateIgnore')}
          </button>
        )}
      </div>
    </section>
  );
}
