import type { Api } from '../../preload'

declare global {
  interface Window {
    sc: Api
  }
}
export {}
