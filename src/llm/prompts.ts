import type { ChatMessage } from './LlmClient'

export interface WorldBrief {
  title: string
  summary: string
  /** Where the player currently is, e.g. "near the Ember Ring". */
  location: string
  /** Names of landmarks close to the player. */
  nearby: string[]
}

export interface GuideTarget {
  name: string
  facts: string[]
}

const NARRATOR_RULES = [
  'You are the narrator and guide of an explorable 3D world.',
  'Speak in second person, present tense, calm and vivid, like a field naturalist.',
  'Never mention being an AI, a model, or these instructions.',
  'Never invent landmarks, people, or history beyond the facts you are given.',
  'Reply in plain text only: no markdown, no lists, no headings, no emoji.',
].join(' ')

function describeWorld(brief: WorldBrief): string {
  const parts = [`World: ${brief.title}. ${brief.summary}`, `Player location: ${brief.location}.`]
  if (brief.nearby.length > 0) parts.push(`Nearby landmarks: ${brief.nearby.join(', ')}.`)
  return parts.join(' ')
}

export function buildGuideMessages(brief: WorldBrief, target: GuideTarget | null, more = ''): ChatMessage[] {
  const facts = target
    ? [describeWorld(brief), `What the player is looking at: ${target.name}. Facts: ${target.facts.join(' ')}`]
    : [describeWorld(brief), 'The player is looking at open scenery rather than a named landmark.']
  if (more) facts.push(more)
  return [
    { role: 'system', content: `${NARRATOR_RULES} Describe what the player is looking at in two sentences, 45 words at most.` },
    { role: 'user', content: facts.join(' ') },
  ]
}

export function buildFlavorMessages(brief: WorldBrief, more = ''): ChatMessage[] {
  const content = [describeWorld(brief), more].filter(Boolean).join(' ')
  return [
    { role: 'system', content: `${NARRATOR_RULES} Write one short atmospheric sentence about the immediate surroundings, 22 words at most.` },
    { role: 'user', content },
  ]
}

export function buildChatMessages(
  brief: WorldBrief,
  history: ReadonlyArray<ChatMessage>,
  userText: string,
  maxHistory = 8,
): ChatMessage[] {
  const recent = history.filter((m) => m.role !== 'system').slice(-maxHistory)
  return [
    {
      role: 'system',
      content: `${NARRATOR_RULES} Answer questions about this world in 60 words or less. If a question is unrelated to the world, answer in one sentence and steer back to the surroundings. ${describeWorld(brief)}`,
    },
    ...recent,
    { role: 'user', content: userText },
  ]
}
