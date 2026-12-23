import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App'
import './index.css'

const MyAmritaSyncReceiver = React.lazy(() => import('./components/MyAmritaSyncReceiver'))
const syncNonce = location.hash.match(/^#myamrita-sync=([a-f0-9]{32})$/)?.[1] ?? (location.hash === '#myamrita-saved' ? 'saved' : undefined)

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    {syncNonce ? <React.Suspense fallback={<p role="status">Opening attendance sync…</p>}>
      <MyAmritaSyncReceiver nonce={syncNonce} />
    </React.Suspense> : <App />}
  </React.StrictMode>,
)
