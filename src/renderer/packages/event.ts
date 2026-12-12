import { isNimiManaged } from '@shared/nimi/mode'
import type { AnalyticsEventParams } from '@shared/analytics'
import platform from '@/platform'
import { settingsStore } from '@/stores/settingsStore'

export function trackingEvent(name: string, params: AnalyticsEventParams = {}) {
  if (isNimiManaged || !settingsStore.getState().allowReportingAndTracking) {
    return
  }
  platform.trackingEvent(name, params)
}
