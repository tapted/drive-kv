import { DriveSyncPanel, type DriveSyncPanelProps } from './DriveSyncPanel.js';
import { CloseIcon, CloudIcon } from './icons.js';

export interface DriveSyncDrawerProps extends DriveSyncPanelProps {
  /** Controls whether the slide-over drawer is open. */
  open: boolean;
  /** Called when the backdrop or close button is clicked. */
  onClose: () => void;
  /** Drawer header title. Defaults to `'Google Drive Sync'`. */
  title?: string;
}

/**
 * Slide-over drawer wrapper around `DriveSyncPanel`.
 */
export function DriveSyncDrawer({
  open,
  onClose,
  title = 'Google Drive Sync',
  ...panelProps
}: DriveSyncDrawerProps) {
  if (!open) return null;

  return (
    <div className="dkv-root dkv-drawer-overlay" onClick={onClose}>
      <div className="dkv-drawer" onClick={(e) => e.stopPropagation()}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <h2
            style={{
              margin: 0,
              display: 'flex',
              alignItems: 'center',
              gap: 8,
              fontSize: 18,
              fontWeight: 600,
            }}
          >
            <CloudIcon size={18} style={{ color: 'var(--dkv-accent)' }} />
            {title}
          </h2>
          <button
            type="button"
            className="dkv-btn dkv-btn-icon dkv-btn-ghost"
            onClick={onClose}
            aria-label="Close drawer"
          >
            <CloseIcon size={16} />
          </button>
        </div>

        <DriveSyncPanel {...panelProps} />
      </div>
    </div>
  );
}
