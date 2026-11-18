import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import './theme-court.css'
import { initTheme } from './theme'
import App from './App.tsx'

// before the first paint, so the page never flashes the other look
initTheme()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
