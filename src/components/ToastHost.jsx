// SPDX-License-Identifier: Apache-2.0
/**
 * Sonner 风格轻量堆叠 Toast 通知容器（零依赖，带弹簧入场与自动消失）。
 */
import Icon from './Icon';

const ICON_BY_TONE = {
  ok: 'checkCircle',
  warn: 'alert',
  error: 'alert',
  info: 'info',
};

export default function ToastHost({ toasts, onDismiss }) {
  if (!toasts || toasts.length === 0) return null;

  return (
    <div className="toast-host" role="region" aria-label="系统通知" aria-live="polite">
      {toasts.map(t => (
        <div key={t.id} className={'toast-item tone-' + (t.tone || 'info')}>
          <span className="toast-ic">
            <Icon name={ICON_BY_TONE[t.tone] || 'info'} size={15} />
          </span>
          <span className="toast-msg">{t.text}</span>
          <button
            type="button"
            className="toast-x"
            onClick={() => onDismiss(t.id)}
            aria-label="关闭提示"
          >
            <Icon name="close" size={12} />
          </button>
        </div>
      ))}
    </div>
  );
}
