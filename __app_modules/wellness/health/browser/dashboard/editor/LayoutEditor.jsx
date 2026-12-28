import { LayoutEditor as Editor } from '@/lib/ui/dashboard/editor/LayoutEditor.jsx'
import { healthAdapter } from './adapter.js'
import { TileOptions } from './TileInspector.jsx'
import './editor.scss'

const adapter = { ...healthAdapter, TileOptions }
export function LayoutEditor(props) {
  return <Editor {...props} adapter={adapter} />
}
