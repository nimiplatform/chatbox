import type {
  NimiModelPillElement,
  NimiModelPillIntrinsicProps,
  NimiShellElement,
  NimiShellIntrinsicProps,
  NimiStatusPillElement,
  NimiStatusPillIntrinsicProps,
} from '@nimiplatform/app-shell'
import type { DetailedHTMLProps, HTMLAttributes } from 'react'

declare module 'react' {
  namespace JSX {
    interface IntrinsicElements {
      'nimi-shell': DetailedHTMLProps<HTMLAttributes<NimiShellElement>, NimiShellElement> & NimiShellIntrinsicProps
      'nimi-status-pill': DetailedHTMLProps<HTMLAttributes<NimiStatusPillElement>, NimiStatusPillElement> &
        NimiStatusPillIntrinsicProps
      'nimi-model-pill': DetailedHTMLProps<HTMLAttributes<NimiModelPillElement>, NimiModelPillElement> &
        NimiModelPillIntrinsicProps
    }
  }
}
