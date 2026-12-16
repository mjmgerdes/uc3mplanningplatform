import { generateSchedules, type GeneratorInput } from '../domain/generator.ts'

self.onmessage = (e: MessageEvent<GeneratorInput>) => {
  self.postMessage(generateSchedules(e.data))
}
