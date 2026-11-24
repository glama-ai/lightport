import { createModelResponseParams, OpenAICreateModelResponseTransformer } from '../open-ai-base';
import { defineOpenAICompatibleProvider } from '../open-ai-base/define';
import type { ProviderConfigs } from '../types';

const chat = defineOpenAICompatibleProvider({
  name: 'acedatacloud',
  baseURL: 'https://api.acedata.cloud',
  endpoints: { chatComplete: { path: '/v1/chat/completions', defaultModel: null } },
  nativeResponses: true,
});

const AceDataCloudConfig: ProviderConfigs = {
  ...chat,
  createModelResponse: createModelResponseParams([]),
  responseTransforms: {
    ...chat.responseTransforms,
    createModelResponse: OpenAICreateModelResponseTransformer('acedatacloud'),
  },
  api: {
    ...chat.api,
    getEndpoint: (args) =>
      args.fn === 'createModelResponse' ? '/v1/responses' : chat.api.getEndpoint(args),
  },
};

export default AceDataCloudConfig;
