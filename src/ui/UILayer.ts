import { ChatPanel } from './ChatPanel'
import { Hud } from './Hud'
import { LoadingScreen } from './LoadingScreen'
import { PauseMenu } from './PauseMenu'

/** Composition root for the DOM UI. App wires the callbacks on each part. */
export class UILayer {
  readonly loading = new LoadingScreen()
  readonly hud = new Hud()
  readonly chat = new ChatPanel()
  readonly menu = new PauseMenu()
}
