import { getNimiShell, requireNimiRuntime } from '@nimiplatform/app-shell'
import { isNimiManaged } from '@shared/nimi/mode'
import { getThemeDesign } from '@/hooks/useAppTheme'
import { navigateToDynamicPath, router } from '@/router'

export function navigateToSettings(path?: string) {
  if (isNimiManaged && path && /^\/?(?:provider|default-models)(?:\/|$)/.test(path)) {
    const shell = getNimiShell()
    if (shell?.scope && !shell.scope.signal.aborted) {
      shell.openCenter({ section: 'models' })
    } else {
      void requireNimiRuntime({ feature: 'Models', action: 'models' })
    }
    return
  }
  if (window.matchMedia(`(max-width:${getThemeDesign('light', 'en').breakpoints?.values?.sm || 640}px)`).matches) {
    navigateToDynamicPath({
      to: `/settings${path ? (path.startsWith('/') ? path : `/${path}`) : ''}`,
    })
  } else {
    navigateToDynamicPath({
      to: router.state.location.pathname,
      search: {
        settings: `/settings${path ? (path.startsWith('/') ? path : `/${path}`) : ''}`,
      },
      mask: {
        to: '/settings',
      },
    })
  }
}
