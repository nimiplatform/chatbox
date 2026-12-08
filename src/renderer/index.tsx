import { lazy, StrictMode, Suspense } from 'react'
import { createRoot } from 'react-dom/client'
import { isNimiManaged } from '@shared/nimi/mode'

const Product = lazy(async () => {
  const module = await import('./product')
  await module.ready
  return { default: module.ChatboxProduct }
})
const content = (
  <Suspense fallback={null}>
    <Product />
  </Suspense>
)
const root = createRoot(document.getElementById('root')!)
if (isNimiManaged) {
  void import('./nimi/ManagedChat').then(({ default: ManagedChat }) => {
    document.querySelector('.splash-screen')?.remove()
    root.render(
      <StrictMode>
        <ManagedChat>{content}</ManagedChat>
      </StrictMode>
    )
  })
} else {
  root.render(<StrictMode>{content}</StrictMode>)
}
