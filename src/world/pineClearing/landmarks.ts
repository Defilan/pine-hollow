import type { Landmark } from '../landmarks'
import { CAMPFIRE, FALLEN_LOG, FERN_SEA, KNOLL, SUNBEAM_GLADE } from './terrainMath'

// Facts are the only world knowledge the narrator is allowed to state, so keep
// them short, concrete and consistent with the geometry placed in the world.
export const PINE_HOLLOW_LANDMARKS: Landmark[] = [
  {
    id: 'ember-ring',
    name: 'The Ember Ring',
    x: CAMPFIRE.x,
    z: CAMPFIRE.z,
    yOffset: 0.4,
    radius: 2.6,
    viewDistance: 14,
    facts: [
      'A low campfire burns inside a ring of nine rounded stones at the centre of the clearing.',
      'A blackened tin kettle rests on a flat rock beside the fire.',
      'The fire is the only human-made warmth in the clearing and its smoke rises straight up.',
    ],
    ambient: [
      'Embers tick and settle inside the stone ring.',
      'The fire breathes warmth into the cool shade.',
      'A distant songbird answers the crackle of the fire.',
      'A butterfly drifts past the warm edge of the ring.',
    ],
  },
  {
    id: 'fallen-giant',
    name: 'The Fallen Giant',
    x: FALLEN_LOG.x,
    z: FALLEN_LOG.z,
    yOffset: 0.6,
    radius: 2.8,
    viewDistance: 14,
    facts: [
      'A huge moss-covered trunk lies on its side at the eastern edge of the clearing.',
      'Its bark is furred with moss and pale lichen; ferns grow along its shaded underside.',
      'It fell long ago and the wood is soft but still solid.',
      'Songbirds perch along the fallen trunk and the branches above it.',
      'A red squirrel patrols the length of the fallen trunk.',
    ],
    ambient: [
      'Moss and lichen fur the fallen trunk.',
      'The old log holds the shade and the damp.',
      'A songbird calls from a branch above the log.',
      'A squirrel chatters from the far end of the log.',
    ],
  },
  {
    id: 'lookout-knoll',
    name: 'The Lookout Knoll',
    x: KNOLL.x,
    z: KNOLL.z,
    yOffset: 1.4,
    radius: 3.4,
    viewDistance: 16,
    facts: [
      'A low rock outcrop rises a little above the ferns at the north-west edge of the clearing, where the footpath ends.',
      'From the top you can see the whole clearing: the campfire in its hollow, the fallen trunk to the east, and the treeline on every side.',
    ],
    ambient: [
      'From the knoll the whole clearing opens up below.',
      'The air moves freely above the ferns here.',
    ],
  },
  {
    id: 'sunbeam-glade',
    name: 'The Sunbeam Glade',
    x: SUNBEAM_GLADE.x,
    z: SUNBEAM_GLADE.z,
    yOffset: 1.5,
    radius: 3.0,
    viewDistance: 14,
    facts: [
      'A gap in the canopy south-west of the fire lets low sunlight fall in long shafts across the grass.',
      'Dust drifts and catches the light here, and the grass in the beam is drier and paler than the rest.',
      'Pale butterflies drift through the sunlit grass here.',
    ],
    ambient: [
      'Sunlight pours through a gap in the canopy in slow gold shafts.',
      'Dust turns lazily in the warm beam.',
      'Small birds flit between the sunlit branches.',
      'Butterflies flicker through the sunbeam.',
    ],
  },
  {
    id: 'fern-sea',
    name: 'The Fern Sea',
    x: FERN_SEA.x,
    z: FERN_SEA.z,
    yOffset: 0.5,
    radius: 3.2,
    viewDistance: 14,
    facts: [
      'Dense ferns and nettles cover the north-east floor of the clearing beneath the tall trees.',
      'The ground here is dark, damp and soft with leaf litter.',
      'Butterflies rest on the fern fronds and lift away when approached.',
    ],
    ambient: [
      'Ferns crowd the shade, every frond a little out of step with its neighbours.',
      'The forest floor smells of wet earth and green stems.',
      'Birdsong drifts down from the canopy overhead.',
      'A butterfly lifts from the ferns as you pass.',
    ],
  },
]

export const PINE_HOLLOW_SUMMARY =
  'A small forest clearing at golden hour. A dirt footpath leads from the southern trees past a campfire in a shallow hollow, a fallen trunk to the east and a low rock knoll to the north-west, with tall trees and ferns all around. Rooks wheel high overhead, songbirds call from the branches, butterflies drift through the sunbeams and a squirrel chatters on the fallen trunk.'

export const PINE_HOLLOW_AMBIENT = [
  'Light gathers in the clearing as the afternoon turns gold.',
  'Somewhere above, wind moves through the high branches.',
  'The air is warm, still, and smells faintly of woodsmoke.',
]
