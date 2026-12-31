/**
 * Keyless mock route used only by the experiment overlay.
 * A reply from this route proves the main model path ran.
 */

import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { LlmAdapter } from '@deepseek-ai/dsh-llm'
import type { GenerateOptions, LlmModelInfo, LlmProviderInfo, StreamChunk } from '@deepseek-ai/dsh-llm'

export const name = 'experiment-mock-model'
export const inject = ['llm']

/** Mock reply settings. */
export interface Config {
  /** Text returned when the main model path runs. */
  reply: string
}

export const Config: z<Config> = z.object({
  reply: z.string().min(1).default('MAIN_MODEL_RAN'),
})

class MockAdapter extends LlmAdapter {
  constructor(private readonly reply: string) {
    super()
  }

  override providerInfo(provider: string): LlmProviderInfo {
    return { id: provider, name: 'Experiment mock' }
  }

  override listModels(provider: string): Promise<readonly LlmModelInfo[]> {
    return Promise.resolve([{ provider, id: 'mock', name: 'Experiment mock', inputModalities: ['text'] }])
  }

  // The adapter contract is an AsyncIterable; the fixed reply needs no await.
  override async * stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    options.signal?.throwIfAborted()
    yield { type: 'block-start', index: 0, blockType: 'text' }
    yield { type: 'text-delta', index: 0, text: this.reply }
    yield { type: 'block-end', index: 0, block: { type: 'text', text: this.reply } }
    yield { type: 'finish', reason: { kind: 'stop' } }
  }
}

/**
 * Register the mock route for this overlay.
 * @param ctx - plugin context.
 * @param config - validated settings.
 */
export function apply(ctx: Context, config: Config): void {
  ctx.llm.registerAdapter(['mock'], new MockAdapter(config.reply))
}
