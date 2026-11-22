import { GatewayError } from '../../errors/GatewayError';
import { externalServiceFetch } from '../../utils/fetch';
import {
  AnthropicChatCompleteConfig,
  getAnthropicChatCompleteResponseTransform,
  getAnthropicStreamChunkTransform,
} from '../anthropic/chatComplete';
import { AnthropicMessagesConfig, AnthropicMessagesResponseTransform } from '../anthropic/messages';
import { createModelResponseParams, OpenAICreateModelResponseTransformer } from '../open-ai-base';
import { defineOpenAICompatibleProvider } from '../open-ai-base/define';
import type { ProviderConfigs } from '../types';

export const ACE_CATALOG_URL = 'https://platform.acedata.cloud/api/v1/models/?type=chat';
type Protocol = 'chat_completions' | 'messages';
const requestProtocols = new WeakMap<object, Protocol>();

/** Use published API contracts, never model-name guesses or another vendor's metadata. */
export function catalogProtocols(payload: unknown): Map<string, Protocol> {
  const result = new Map<string, Protocol>();
  for (const row of (payload as any)?.data ?? []) {
    if (row?.type !== 'chat' || typeof row.id !== 'string' || !row.id) continue;
    const protocols = new Set(
      (Array.isArray(row.endpoints) ? row.endpoints : [])
        .filter(
          (endpoint: any) =>
            endpoint?.auth === 'bearer' &&
            endpoint.base_url ===
              (endpoint.protocol === 'messages'
                ? 'https://api.acedata.cloud'
                : 'https://api.acedata.cloud/v1') &&
            ((endpoint.protocol === 'chat_completions' &&
              endpoint.path === '/v1/chat/completions') ||
              (endpoint.protocol === 'messages' && endpoint.path === '/v1/messages')),
        )
        .map((endpoint: any) => endpoint.protocol),
    );
    if (protocols.has('chat_completions')) result.set(row.id, 'chat_completions');
    else if (protocols.has('messages')) result.set(row.id, 'messages');
  }
  return result;
}

function createCatalogLoader() {
  let catalog = new Map<string, Protocol>();
  let expiresAt = 0;
  let pending: Promise<Map<string, Protocol>> | undefined;
  return async () => {
    if (Date.now() < expiresAt) return catalog;
    if (!pending) {
      pending = (async () => {
        try {
          // This public metadata request never receives the caller's API key.
          const response = await externalServiceFetch(ACE_CATALOG_URL, {
            signal: AbortSignal.timeout(8000),
          });
          if (!response.ok) throw new Error('Catalog request failed');
          const next = catalogProtocols(await response.json());
          if (!next.size) throw new Error('Catalog has no published chat protocols');
          catalog = next;
          expiresAt = Date.now() + 5 * 60_000;
        } catch {
          if (!catalog.size)
            throw new GatewayError(
              'Ace Data Cloud model catalog is unavailable. Try again later.',
              503,
            );
          // Keep the last known good contracts, and back off before refreshing again.
          expiresAt = Date.now() + 30_000;
        } finally {
          pending = undefined;
        }
        return catalog;
      })();
    }
    return pending;
  };
}

const loadCatalog = createCatalogLoader();
const chatConfig = defineOpenAICompatibleProvider({
  name: 'acedatacloud',
  baseURL: 'https://api.acedata.cloud',
  endpoints: { chatComplete: { path: '/v1/chat/completions', defaultModel: null } },
  nativeResponses: true,
});

const responseTransforms = {
  ...chatConfig.responseTransforms,
  messages: AnthropicMessagesResponseTransform,
  createModelResponse: OpenAICreateModelResponseTransformer('acedatacloud'),
};

const AceDataCloudConfig: ProviderConfigs = {
  ...chatConfig,
  nativeMessages: true,
  messages: AnthropicMessagesConfig,
  createModelResponse: createModelResponseParams([]),
  responseTransforms,
  getConfig: ({ params }) => {
    if (requestProtocols.get(params) !== 'messages') return AceDataCloudConfig;
    return {
      ...AceDataCloudConfig,
      chatComplete: {
        ...AnthropicChatCompleteConfig,
        model: { param: 'model', required: true },
        // A request budget is the caller's choice, not a catalog context limit.
        max_tokens: { param: 'max_tokens', required: true },
      },
      responseTransforms: {
        ...responseTransforms,
        chatComplete: getAnthropicChatCompleteResponseTransform('acedatacloud'),
        'stream-chatComplete': getAnthropicStreamChunkTransform('acedatacloud'),
      },
    };
  },
  api: {
    ...chatConfig.api,
    getBaseURL: async ({ fn, params }: any) => {
      if (fn === 'chatComplete' && params) {
        const protocol = (await loadCatalog()).get(params.model);
        if (!protocol)
          throw new GatewayError(
            'Select a chat model from the Ace Data Cloud public catalog.',
            400,
          );
        if (
          protocol === 'messages' &&
          params.max_tokens == null &&
          params.max_completion_tokens == null
        ) {
          throw new GatewayError(
            'This Ace Data Cloud model requires max_tokens or max_completion_tokens.',
            400,
          );
        }
        requestProtocols.set(params, protocol);
      }
      return 'https://api.acedata.cloud';
    },
    getEndpoint: (args: any) => {
      if (
        args.fn === 'messages' ||
        (args.fn === 'chatComplete' &&
          requestProtocols.get(args.gatewayRequestBodyJSON) === 'messages')
      )
        return '/v1/messages';
      if (args.fn === 'createModelResponse') return '/v1/responses';
      return chatConfig.api.getEndpoint(args);
    },
    headers: (args: any) => ({
      ...chatConfig.api.headers(args),
      ...((args.fn === 'messages' ||
        requestProtocols.get(args.gatewayRequestBody) === 'messages') && {
        'anthropic-version': args.headers?.['anthropic-version'] ?? '2023-06-01',
      }),
    }),
  },
};

export default AceDataCloudConfig;
