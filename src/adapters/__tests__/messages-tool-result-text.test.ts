import { describe, test, expect } from 'vitest';
import { transformMessagesToChatCompletions } from '../messages/requestTransform';

describe('Messages → Chat Completions: text next to tool results', () => {
  const request = () => ({
    model: 'gpt-4',
    max_tokens: 100,
    messages: [
      { role: 'user' as const, content: 'What is the weather in Paris?' },
      {
        role: 'assistant' as const,
        content: [
          { type: 'tool_use', id: 'toolu_1', name: 'get_weather', input: { city: 'Paris' } },
        ],
      },
      {
        role: 'user' as const,
        content: [
          { type: 'tool_result', tool_use_id: 'toolu_1', content: '18°C, sunny' },
          { type: 'text', text: 'Answer in Celsius.' },
        ],
      },
    ],
  });

  test('keeps a text block that follows the tool results', () => {
    const result = transformMessagesToChatCompletions(request());

    expect(result.messages).toEqual([
      { role: 'user', content: 'What is the weather in Paris?' },
      expect.objectContaining({ role: 'assistant' }),
      { role: 'tool', tool_call_id: 'toolu_1', content: '18°C, sunny' },
      { role: 'user', content: 'Answer in Celsius.' },
    ]);
  });

  test('a message with only tool results gives only tool messages', () => {
    const req = request();
    req.messages[2].content = [
      { type: 'tool_result', tool_use_id: 'toolu_1', content: '18°C, sunny' },
    ] as any;
    const result = transformMessagesToChatCompletions(req);

    expect(result.messages).toHaveLength(3);
    expect(result.messages![2]).toEqual({
      role: 'tool',
      tool_call_id: 'toolu_1',
      content: '18°C, sunny',
    });
  });
});
