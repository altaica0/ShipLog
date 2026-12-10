/// <reference types="vite/client" />
import type { ShipLogApi } from '../../shared/types'

declare global {
  interface Window {
    shiplog: ShipLogApi
  }
}
