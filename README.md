# Lightport

A lightweight AI gateway that makes LLM providers OpenAI-compatible.

## Goal

Lightport does one thing: it accepts OpenAI-compatible requests, transforms them for the target provider, and returns the response. That's it.

Retries, secret management, caching, rate limiting, and other operational concerns are explicitly non-goals. Those are better handled either at a service layer above Lightport or as custom middleware.

**Supported endpoints:**

- `POST /v1/chat/completions`
- `POST /v1/completions`
- `POST /v1/responses` (+ GET, DELETE, input_items)
- `POST /v1/images/generations` (served by the providers that offer image generation — OpenAI, Azure OpenAI, OpenRouter, Bedrock, Vertex AI, Stability AI and others; the rest answer 400)

**Supported providers:** Ace Data Cloud, OpenAI, Anthropic, Azure OpenAI, Google Gemini, Vertex AI, Bedrock, Cohere, Mistral, Groq, Deepseek, Together AI, Fireworks, Ollama, and [more](src/providers/) (78 total).

## Background

Lightport started as a fork of [Portkey AI Gateway](https://github.com/portkey-ai/gateway). Our sole use case for the gateway has always been making AI providers OpenAI-compatible – we only needed the request/response transformation layer.

Since then, Portkey has evolved into a full-featured AI gateway with guardrails, fallbacks, automatic retries, load balancing, smart caching, usage analytics, cost management, and more. We believe those capabilities belong at a higher abstraction level – which is what [Glama](https://glama.ai/ai/gateway) provides – rather than in the gateway itself.

Concretely, Lightport routes each request to a single provider, once. A config carrying `strategy` or `targets` is refused, because nothing here resolves a target; a config carrying `retry` or `cache` is served with a warning in the log, because nothing here acts on either. `request_timeout` is the exception in that list and is honoured.

Since forking, we have fixed numerous bugs, added integration tests for every provider, and continue to actively maintain the gateway as it directly powers [Glama](https://glama.ai/ai/gateway).

If you need a lightweight proxy that makes LLM providers OpenAI-compatible, Lightport is for you. If you need an enterprise gateway with all the bells and whistles, consider [Portkey Gateway](https://github.com/portkey-ai/gateway).

## Quickstart

```bash
pnpx lightport
```

The gateway runs on `http://localhost:8787`.

### From source

```bash
pnpm install
pnpm dev
```

### Make a request

```bash
curl http://localhost:8787/v1/chat/completions \
  -H "Content-Type: application/json" \
  -H "x-lightport-provider: openai" \
  -H "Authorization: Bearer sk-YOUR-KEY" \
  -d '{
    "model": "gpt-4o-mini",
    "messages": [{"role": "user", "content": "Hello!"}]
  }'
```

Set the provider via `x-lightport-provider` header and pass credentials via `Authorization` (or provider-specific headers like `x-api-key` for Anthropic).

### Ace Data Cloud

Choose the registered provider `acedatacloud`; no custom host is required.
Lightport reads the [public chat catalog](https://platform.acedata.cloud/api/v1/models/?type=chat)
and routes each model to its published Chat Completions or native Messages API.
The catalog refreshes every five minutes; temporary refresh errors retain the last
known contracts. This metadata request never contains your credential. Models are
not limited to the example below, and image-only/embedding models are not treated
as chat models. Chat models that can also produce images remain selectable.

Native `POST /v1/messages` and `POST /v1/responses` are also available for models
whose catalog lists those protocols. All requests use the caller's Bearer token.
Choose a model explicitly; there is no default paid model. Messages models require
a caller-provided `max_tokens` (or `max_completion_tokens` on the Chat Completions
route). Context limits, tool capabilities and prices are not guessed from vendor
model names. Custom hosts keep the caller's OpenAI-compatible routing and do not
receive official Ace catalog metadata. Media generation and embedding endpoints
are not implemented by this provider.

Obtain an API Token from [Ace Data Cloud Applications](https://platform.acedata.cloud/console/applications?utm_source=opensource&utm_medium=referral&utm_campaign=evergreen&utm_content=lightport_readme_api_key):
register/sign in, initialize General application if necessary, copy a key or
create a dedicated key, and check its API access, expiration, usage cap and balance.
The redacted screenshots below show the real Ace Applications key-copy and
credential-creation controls. They come from the [SunoDify onboarding guide](https://github.com/AceDataCloud/SunoDify/blob/8d3d03570e73324220f111f7fe343da0792a8071/README.md),
checked 2026-10-18. The example key name is from that source; choose a dedicated
Lightport name. These are Ace account screens, not a Glama model-menu screenshot.

![Copy a redacted Ace application API key](https://raw.githubusercontent.com/AceDataCloud/SunoDify/8d3d03570e73324220f111f7fe343da0792a8071/_assets/tutorial/get-api-key-en.png)

![Create an optional dedicated Ace API credential](https://raw.githubusercontent.com/AceDataCloud/SunoDify/8d3d03570e73324220f111f7fe343da0792a8071/_assets/tutorial/create-api-key-en.png)

Use the generation API Token, not a platform-management token. API calls may be
billed at the [current model price](https://platform.acedata.cloud/models?utm_source=opensource&utm_medium=referral&utm_campaign=evergreen&utm_content=lightport_readme_pricing).

```bash
curl http://localhost:8787/v1/chat/completions \
  -H "Content-Type: application/json" \
  -H "x-lightport-provider: acedatacloud" \
  -H "Authorization: Bearer YOUR_API_TOKEN" \
  -d '{"model":"gpt-4.1-mini","messages":[{"role":"user","content":"Hello"}]}'
```

This is a native Lightport provider entry. Its presence in the open-source
registry does not establish inclusion in Glama's hosted model menu, which has
its own curated provider policy.

### Provider-specific headers

Some providers require additional headers:

| Provider     | Headers                                                                                               |
| ------------ | ----------------------------------------------------------------------------------------------------- |
| Azure OpenAI | `x-lightport-azure-resource-name`, `x-lightport-azure-deployment-id`, `x-lightport-azure-api-version` |
| Bedrock      | `x-lightport-aws-access-key-id`, `x-lightport-aws-secret-access-key`, `x-lightport-aws-region`        |
| Vertex AI    | `x-lightport-vertex-project-id`, `x-lightport-vertex-region`                                          |
| Custom host  | `x-lightport-custom-host`                                                                             |

### HTTP proxy

Route provider requests through an HTTP proxy by setting the `x-lightport-proxy-url` header:

```bash
curl http://localhost:8787/v1/chat/completions \
  -H "Content-Type: application/json" \
  -H "x-lightport-provider: openai" \
  -H "x-lightport-proxy-url: http://user:pass@proxy.internal:8080" \
  -H "Authorization: Bearer sk-YOUR-KEY" \
  -d '{
    "model": "gpt-4o-mini",
    "messages": [{"role": "user", "content": "Hello!"}]
  }'
```

### Request timing

Every response carries a `Server-Timing` header breaking the request into stages, and the same breakdown is logged once per request:

```
server-timing: total;dur=3020.2, parse;dur=0.2, validate;dur=0.3, transform;dur=0.2,
               socket;dur=3.3, ttfb;dur=3007.5, read;dur=2.2
```

`socket` is time spent acquiring an upstream connection (queueing, DNS, TCP, TLS); `ttfb` is time spent waiting for the provider to answer. A slow gateway and a slow provider are indistinguishable from the outside — these tell them apart. The log line also reports `send` (writing the response back) and covers requests whose caller hung up before reading any header.

## Scripts

```bash
pnpm dev           # Development server with hot reload
pnpm build         # Production build
pnpm start:node    # Start production server
pnpm test          # Run tests
pnpm lint          # Lint code
pnpm format        # Format and auto-fix
pnpm knip          # Find unused code/dependencies
```

### Testing with provider credentials

Copy `.env.example` to `.env` and fill in API keys for the providers you want to test. Tests automatically load `.env` and skip providers without credentials.

```bash
cp .env.example .env
# fill in your keys
pnpm test
```

## Architecture

```
Request
  -> bodyParser middleware (parse JSON/FormData)
  -> requestValidator (require provider header)
  -> handler (chatCompletions / completions / modelResponses)
    -> constructConfigFromRequestHeaders()
    -> tryPost()
      -> adapter transform (if needed for responses/messages API)
      -> provider lookup + transformToProviderRequest()
      -> fetch to provider
      -> responseHandler() (transform response back)
    -> Response
```

The provider system (`src/providers/`) contains 77 provider implementations. Each defines:

- API config (base URL, endpoints, headers)
- Request parameter transforms
- Response transforms (streaming + non-streaming)
