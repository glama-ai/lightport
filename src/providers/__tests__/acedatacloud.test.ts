import { afterEach, describe, expect, it, vi } from 'vitest';
import createApp from '../../index';
import http from 'node:http';
import getPort from 'get-port';
import Providers from '..';
import { VALID_PROVIDERS } from '../valid';
import AceDataCloudConfig, { ACE_CATALOG_URL, catalogProtocols } from '../acedatacloud';
import * as transport from '../../utils/fetch';
import { supportsMessagesApiNatively } from '../../adapters/messages';
import { OpenAIChatCompleteConfig } from '../openai/chatComplete';
import { transformUsingProviderConfig } from '../../services/transformToProviderRequest';
import type { Params } from '../../types/requestBody';

const apps: Array<ReturnType<typeof createApp>> = [];
const servers: http.Server[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(apps.splice(0).map((app) => app.close()));
  await Promise.all(
    servers.splice(0).map(
      (server) =>
        new Promise<void>((resolve) => {
          server.closeAllConnections();
          server.close(() => resolve());
        }),
    ),
  );
});

const tool = {
  type: 'function',
  function: { name: 'lookup', parameters: { type: 'object', properties: {} } },
};

describe('Ace Data Cloud provider', () => {
  const endpoint = (protocol: string) => ({
    protocol,
    path: protocol === 'messages' ? '/v1/messages' : '/v1/chat/completions',
    base_url:
      protocol === 'messages' ? 'https://api.acedata.cloud' : 'https://api.acedata.cloud/v1',
    auth: 'bearer',
  });

  it('selects published protocols and retains image-capable chat models without guessing', () => {
    expect([
      ...catalogProtocols({
        data: [
          {
            id: 'gpt-4o-image',
            type: 'chat',
            capabilities: ['image_generation'],
            endpoints: [endpoint('chat_completions')],
          },
          { id: 'new-messages-model', type: 'chat', endpoints: [endpoint('messages')] },
          {
            id: 'dual-model',
            type: 'chat',
            endpoints: [endpoint('messages'), endpoint('chat_completions')],
          },
          { id: 'image-only', type: 'image', endpoints: [endpoint('chat_completions')] },
          { id: 'unknown-protocol', type: 'chat' },
          {
            id: 'wrong-host',
            type: 'chat',
            endpoints: [{ ...endpoint('chat_completions'), base_url: 'https://example.org' }],
          },
        ],
      }),
    ]).toEqual([
      ['gpt-4o-image', 'chat_completions'],
      ['new-messages-model', 'messages'],
      ['dual-model', 'chat_completions'],
    ]);
  });

  it('routes a Messages-only model through the existing Anthropic adapter with Bearer auth', async () => {
    const realFetch = transport.externalServiceFetch;
    const seen: Array<{ url: string; body: any; headers: any }> = [];
    const fetch = vi
      .spyOn(transport, 'externalServiceFetch')
      .mockImplementation(async (url, options, proxy) => {
        if (url === ACE_CATALOG_URL) {
          expect(options?.headers).toBeUndefined();
          return new Response(
            JSON.stringify({
              data: [
                { id: 'new-messages-model', type: 'chat', endpoints: [endpoint('messages')] },
                { id: 'gpt-4.1-mini', type: 'chat', endpoints: [endpoint('chat_completions')] },
              ],
            }),
            { headers: { 'content-type': 'application/json' } },
          );
        }
        if (url === 'https://api.acedata.cloud/v1/messages') {
          seen.push({ url, body: JSON.parse(String(options?.body)), headers: options?.headers });
          return new Response(
            JSON.stringify({
              id: 'msg_test',
              type: 'message',
              role: 'assistant',
              model: 'new-messages-model',
              content: [{ type: 'text', text: 'Hello' }],
              stop_reason: 'end_turn',
              usage: { input_tokens: 4, output_tokens: 2 },
            }),
            { headers: { 'content-type': 'application/json' } },
          );
        }
        return realFetch(url, options, proxy);
      });
    const app = createApp();
    apps.push(app);
    const response = await app.inject({
      method: 'POST',
      url: '/v1/chat/completions',
      headers: { authorization: 'Bearer test-only', 'x-lightport-provider': 'acedatacloud' },
      payload: {
        model: 'new-messages-model',
        max_tokens: 32,
        messages: [{ role: 'user', content: 'hi' }],
      },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json().choices[0].message.content).toBe('Hello');
    expect(seen[0].body.model).toBe('new-messages-model');
    expect(seen[0].body.max_tokens).toBe(32);
    expect(seen[0].headers.authorization).toBe('Bearer test-only');
    expect(seen[0].headers['x-api-key']).toBeUndefined();
    expect(fetch.mock.calls.filter(([url]) => url === ACE_CATALOG_URL)).toHaveLength(1);
  });

  it.each([
    ['/v1/messages', 'messages'],
    ['/v1/responses', 'createModelResponse'],
  ])('keeps the native %s endpoint', (path, fn) => {
    expect(AceDataCloudConfig.api.getEndpoint({ fn })).toBe(path);
  });

  it('is directly selectable by provider name', () => {
    expect(Providers.acedatacloud).toBe(AceDataCloudConfig);
    expect(VALID_PROVIDERS).toContain('acedatacloud');
  });

  it('uses the unified chat endpoint and caller Bearer credential', async () => {
    const api = AceDataCloudConfig.api;
    expect(await api.getBaseURL({} as any)).toBe('https://api.acedata.cloud');
    expect(api.getEndpoint({ fn: 'chatComplete' } as any)).toBe('/v1/chat/completions');
    expect(api.headers({ providerOptions: { apiKey: 'test-placeholder' } } as any)).toEqual({
      Authorization: 'Bearer test-placeholder',
    });
    expect(api.headers({ providerOptions: {} } as any)).toEqual({});
  });

  it('does not advertise unimplemented media or embedding endpoints', () => {
    for (const fn of ['imageGenerate', 'embed', 'complete']) {
      expect(AceDataCloudConfig.api.getEndpoint({ fn } as any)).toBe('');
    }
    expect(AceDataCloudConfig.nativeResponses).toBe(true);
    expect(supportsMessagesApiNatively('acedatacloud', 'claude-sonnet-5-5')).toBe(true);
  });

  it('keeps the requested model, tools, tool results and streaming options', () => {
    const messages = [
      {
        role: 'assistant',
        content: null,
        tool_calls: [{ id: 'call_1', ...tool, function: { name: 'lookup', arguments: '{}' } }],
      },
      { role: 'tool', tool_call_id: 'call_1', content: 'found' },
    ];
    const result = transformUsingProviderConfig(AceDataCloudConfig.chatComplete!, {
      model: 'gpt-4.1-mini',
      messages,
      tools: [tool],
      tool_choice: 'auto',
      stream: true,
      stream_options: { include_usage: true },
    } as Params);
    expect(result.model).toBe('gpt-4.1-mini');
    expect(result.messages).toEqual(messages);
    expect(result.tools).toEqual([tool]);
    expect(result.tool_choice).toBe('auto');
    expect(result.stream).toBe(true);
    expect(result.stream_options).toEqual({ include_usage: true });
  });

  it('never invents a default model or changes OpenAI defaults', () => {
    const result = transformUsingProviderConfig(AceDataCloudConfig.chatComplete!, {
      messages: [{ role: 'user', content: 'hi' }],
    } as Params);
    expect(result.model).toBeUndefined();
    expect((OpenAIChatCompleteConfig.model as any).default).toBe('gpt-3.5-turbo');
  });

  it('preserves tool calls and usage in a completion response', () => {
    const response = {
      id: 'chatcmpl-test',
      object: 'chat.completion',
      created: 1,
      model: 'gpt-4.1-mini',
      choices: [
        {
          index: 0,
          message: {
            role: 'assistant',
            content: null,
            tool_calls: [{ id: 'call_1', ...tool, function: { name: 'lookup', arguments: '{}' } }],
          },
          finish_reason: 'tool_calls',
        },
      ],
      usage: { prompt_tokens: 12, completion_tokens: 3, total_tokens: 15 },
    };
    const result = (AceDataCloudConfig.responseTransforms.chatComplete as any)(response, 200);
    expect(result.choices[0].message.tool_calls).toEqual(response.choices[0].message.tool_calls);
    expect(result.usage.total_tokens).toBe(15);
    expect(result.provider).toBe('acedatacloud');
  });

  it('passes a streamed tool call and DONE through the actual gateway route', async () => {
    const delta = {
      tool_calls: [
        { index: 0, id: 'call_1', type: 'function', function: { name: 'lookup', arguments: '{}' } },
      ],
    };
    let path: string | undefined;
    let authorization: string | undefined;
    const upstream = http.createServer((request, response) => {
      path = request.url;
      authorization = request.headers.authorization;
      response.writeHead(200, { 'content-type': 'text/event-stream' });
      response.write(
        'data: ' +
          JSON.stringify({ id: 'test', choices: [{ index: 0, delta, finish_reason: null }] }) +
          '\n\n',
      );
      response.end('data: [DONE]\n\n');
    });
    servers.push(upstream);
    const port = await getPort();
    await new Promise<void>((resolve) => upstream.listen(port, '127.0.0.1', resolve));
    const app = createApp();
    apps.push(app);
    const response = await app.inject({
      method: 'POST',
      url: '/v1/chat/completions',
      headers: {
        'content-type': 'application/json',
        authorization: 'Bearer test-placeholder',
        'x-lightport-provider': 'acedatacloud',
        'x-lightport-custom-host': `http://127.0.0.1:${port}`,
      },
      payload: {
        model: 'gpt-4.1-mini',
        messages: [{ role: 'user', content: 'lookup' }],
        stream: true,
      },
    });
    expect(path).toBe('/v1/chat/completions');
    expect(authorization).toBe('Bearer test-placeholder');
    expect(response.statusCode).toBe(200);
    expect(response.body).toContain('lookup');
    expect(response.body).toContain('call_1');
    expect(response.body).toContain('data: [DONE]');
  });
});
