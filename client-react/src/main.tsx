import { createRoot } from 'react-dom/client'
import { Root } from './Session'
import { DeployPreview } from './DeployPreview'
import './style.css'

const preview = new URLSearchParams(location.search).get('demo') === 'deploy'
createRoot(document.getElementById('root')!).render(
  preview ? <DeployPreview /> : <Root />,
)
