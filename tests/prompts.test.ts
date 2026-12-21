import { describe, expect, it } from 'vitest'
import { resolveLookTarget, nearbyLandmarks, type Landmark } from '../src/world/landmarks'
import { buildChatMessages, buildFlavorMessages, buildGuideMessages } from '../src/llm/prompts'
import { QUALITY_PRESETS, detectPreset, isQualityPreset, nextPreset } from '../src/core/Quality'

const LANDMARKS: Landmark[] = [
  {
    id: 'ember-ring',
    name: 'The Ember Ring',
    x: 0,
    z: -5,
    yOffset: 0.3,
    radius: 2.5,
    viewDistance: 14,
    facts: ['A campfire burns inside a ring of nine stones.', 'Someone left a tin kettle on a flat rock.'],
    ambient: ['The embers tick softly.'],
  },
  {
    id: 'knoll',
    name: 'The Lookout Knoll',
    x: -9,
    z: -9,
    yOffset: 1.0,
    radius: 3,
    viewDistance: 14,
    facts: ['A bare rock outcrop rises above the ferns.'],
    ambient: ['Wind moves through the treetops.'],
  },
  {
    id: 'log',
    name: 'The Fallen Giant',
    x: 8,
    z: 3,
    yOffset: 0.6,
    radius: 2.5,
    viewDistance: 14,
    facts: ['A moss-covered trunk lies across the clearing edge.'],
    ambient: ['Moss holds the damp.'],
  },
]

const brief = {
  title: 'Pine Hollow',
  summary: 'A small forest clearing at golden hour.',
  location: 'on the footpath just inside the clearing',
  nearby: ['The Ember Ring'],
}

describe('landmark resolver', () => {
  const origin = { x: 0, y: 1.7, z: 2 }
  const dirTo = (x: number, y: number, z: number) => {
    const dx = x - origin.x
    const dy = y - origin.y
    const dz = z - origin.z
    const l = Math.hypot(dx, dy, dz)
    return { x: dx / l, y: dy / l, z: dz / l }
  }

  it('selects the landmark under the crosshair', () => {
    const target = resolveLookTarget(origin, dirTo(0, 0.3, -5), LANDMARKS)
    expect(target?.id).toBe('ember-ring')
  })

  it('selects a landmark you are standing at even when looking away', () => {
    const target = resolveLookTarget({ x: 0.5, y: 1.7, z: -4.2 }, { x: 0, y: 0.2, z: 1 }, LANDMARKS)
    expect(target?.id).toBe('ember-ring')
  })

  it('returns null when looking at the sky or at nothing named', () => {
    expect(resolveLookTarget(origin, { x: 0, y: 1, z: 0 }, LANDMARKS)).toBeNull()
    expect(resolveLookTarget(origin, { x: 0.2, y: 0, z: 1 }, LANDMARKS)).toBeNull()
  })

  it('does not reach beyond radius plus view distance', () => {
    const far = { x: 0, y: 1.7, z: 40 }
    const dir = { x: 0, y: 0, z: -1 }
    expect(resolveLookTarget(far, dir, LANDMARKS)).toBeNull()
  })

  it('lists nearby landmarks by distance', () => {
    const near = nearbyLandmarks(1, 0, LANDMARKS, 8)
    expect(near.map((l) => l.id)).toEqual(['ember-ring', 'log'])
  })
})

describe('narrator prompts', () => {
  it('grounds the guide in the resolved landmark facts', () => {
    const msgs = buildGuideMessages(brief, { name: 'The Ember Ring', facts: LANDMARKS[0].facts })
    expect(msgs).toHaveLength(2)
    expect(msgs[0].role).toBe('system')
    expect(msgs[1].content).toContain('The Ember Ring')
    expect(msgs[1].content).toContain('nine stones')
    expect(msgs[1].content).toContain('Pine Hollow')
  })

  it('gives a neutral prompt when there is no landmark', () => {
    const msgs = buildGuideMessages(brief, null)
    expect(msgs[1].content).toContain('open scenery')
    expect(msgs[1].content).not.toContain('nine stones')
  })

  it('keeps the flavor prompt short and world-aware', () => {
    const msgs = buildFlavorMessages(brief)
    expect(msgs[1].content).toContain('Pine Hollow')
    expect(msgs[0].content.toLowerCase()).toContain('one short')
  })

  it('trims chat history and appends the newest user message last', () => {
    const history = Array.from({ length: 12 }, (_, i) => ({
      role: (i % 2 === 0 ? 'user' : 'assistant') as 'user' | 'assistant',
      content: `msg ${i}`,
    }))
    const msgs = buildChatMessages(brief, history, 'What is that smell?', 8)
    expect(msgs[0].role).toBe('system')
    expect(msgs[0].content).toContain('Pine Hollow')
    expect(msgs).toHaveLength(1 + 8 + 1)
    expect(msgs[1].content).toBe('msg 4')
    expect(msgs[msgs.length - 1]).toEqual({ role: 'user', content: 'What is that smell?' })
  })
})

describe('quality presets', () => {
  it('cycles low, medium, high, low', () => {
    expect(nextPreset('low')).toBe('medium')
    expect(nextPreset('medium')).toBe('high')
    expect(nextPreset('high')).toBe('low')
  })

  it('reduces cost monotonically from high to low', () => {
    const { low, medium, high } = QUALITY_PRESETS
    expect(low.shadowMapSize).toBeLessThan(medium.shadowMapSize)
    expect(medium.shadowMapSize).toBeLessThan(high.shadowMapSize)
    expect(low.gtao).toBe(false)
    expect(medium.gtao).toBe(true)
    expect(low.godRays).toBe(false)
    expect(low.density).toBeLessThan(medium.density)
    expect(medium.density).toBeLessThan(high.density)
    expect(low.faunaDensity).toBeLessThan(medium.faunaDensity)
    expect(medium.faunaDensity).toBeLessThanOrEqual(high.faunaDensity)
    expect(low.splatMaxStdDev).toBeLessThanOrEqual(medium.splatMaxStdDev)
  })

  it('guesses low for touch devices and weak machines', () => {
    expect(detectPreset({ coarsePointer: true, hardwareConcurrency: 16 })).toBe('low')
    expect(detectPreset({ hardwareConcurrency: 4, devicePixelRatio: 2 })).toBe('low')
    expect(detectPreset({ hardwareConcurrency: 8, devicePixelRatio: 1 })).toBe('medium')
  })

  it('validates preset names', () => {
    expect(isQualityPreset('high')).toBe(true)
    expect(isQualityPreset('ultra')).toBe(false)
  })
})
