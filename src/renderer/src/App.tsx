import PixelIcon, { CLOSE_ICON } from './PixelIcon'
import ShipLogView from './ShipLogView'
import { useShipLog } from './useShipLog'

export default function App() {
  const shipLog = useShipLog()

  return (
    <div className="app">
      <ShipLogView shipLog={shipLog} />

      {shipLog.error && (
        <div className="toast" role="alert">
          <span>{shipLog.error}</span>
          <button className="icon-btn" onClick={() => shipLog.setError(null)} aria-label="Dismiss">
            <PixelIcon rows={CLOSE_ICON} colors={{ k: 'currentColor' }} />
          </button>
        </div>
      )}
    </div>
  )
}
