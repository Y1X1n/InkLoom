import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import { ModelHost } from './Models'
import './base.css'
import './workspace.css'

const root = document.getElementById('root')
if (root) {
  createRoot(root).render(
    <StrictMode>
      <ModelHost>
        <App />
      </ModelHost>
    </StrictMode>,
  )
}
