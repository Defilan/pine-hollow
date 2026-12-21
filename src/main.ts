import './ui/styles.css'
import { App } from './app/App'

const canvas = document.getElementById('scene') as HTMLCanvasElement | null

function showFatal(message: string): void {
  const status = document.getElementById('loading-status')
  const fill = document.getElementById('progress-fill')
  if (status) status.textContent = message
  if (fill) fill.style.width = '100%'
  document.body.dataset.error = message
}

if (!canvas) {
  showFatal('The scene canvas is missing from the page.')
} else {
  try {
    const app = new App(canvas)
    app.init().catch((err: unknown) => {
      console.error(err)
      showFatal(err instanceof Error ? err.message : 'The world failed to start.')
    })
  } catch (err) {
    console.error(err)
    showFatal('WebGL2 is required to run this world. Try a current desktop browser with hardware acceleration enabled.')
  }
}
