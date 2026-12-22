import { describe, test, expect } from 'vitest';
import { transformMessagesToChatCompletions } from '../messages/requestTransform';

describe('Messages → Chat Completions: image sources', () => {
  const request = (source: Record<string, string>) => ({
    model: 'gpt-4',
    max_tokens: 100,
    messages: [
      {
        role: 'user' as const,
        content: [
          { type: 'image', source },
          { type: 'text', text: 'Describe this image.' },
        ],
      },
    ],
  });

  test('passes a URL image source through as its URL', () => {
    const result = transformMessagesToChatCompletions(
      request({ type: 'url', url: 'https://example.com/cat.jpg' }),
    );

    expect(result.messages![0].content).toEqual([
      { type: 'image_url', image_url: { url: 'https://example.com/cat.jpg' } },
      { type: 'text', text: 'Describe this image.' },
    ]);
  });

  test('turns a base64 image source into a data URL', () => {
    const result = transformMessagesToChatCompletions(
      request({ type: 'base64', media_type: 'image/png', data: 'iVBORw0KGgo=' }),
    );

    expect(result.messages![0].content).toEqual([
      { type: 'image_url', image_url: { url: 'data:image/png;base64,iVBORw0KGgo=' } },
      { type: 'text', text: 'Describe this image.' },
    ]);
  });
});
